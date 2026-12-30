import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Account, Keypair, Networks, Operation, Transaction, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk'
import { WalletError } from '../utils/walletAdapters'
import { clearTokens, getAccessToken, getRefreshToken, login, refresh, setTokens } from './authService'

const signTransaction = vi.hoisted(() => {
    // jsdom has its own Uint8Array, but TextEncoder returns Node's. The Stellar SDK
    // needs them to be the same class, as they are in a browser.
    globalThis.Uint8Array = new TextEncoder().encode('').constructor as Uint8ArrayConstructor
    return vi.fn()
})
vi.mock('../utils/walletManager', () => ({ walletManager: { signTransaction } }))

const server = Keypair.random()
const wallet = Keypair.random()
const address = wallet.publicKey()

function challengeFor(account = address, networkPassphrase: string = Networks.TESTNET) {
    return {
        transaction: WebAuth.buildChallengeTx(server, account, 'orbit.example', 300, networkPassphrase, 'orbit.example'),
        networkPassphrase,
    }
}

function tokensFor(account: string, expiresIn = 900) {
    const accessToken = `header.${btoa(JSON.stringify({ sub: account }))}.signature`
    return { accessToken, refreshToken: `refresh-${account}`, expiresIn, refreshExpiresIn: 604800 }
}

/** Answers each path with [status, data]; an error status sends `data` as the error. */
function stubServer(routes: Record<string, [number, unknown]>) {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
        const [status, data] = routes[new URL(url, 'http://localhost').pathname] ?? [404, { code: 'NOT_FOUND', message: 'Not found' }]
        const ok = status < 400
        return new Response(JSON.stringify({ success: ok, data: ok ? data : null, error: ok ? null : data }), { status })
    })
    vi.stubGlobal('fetch', fetchMock)
    return () => fetchMock.mock.calls.map(([url, init]) => [new URL(url, 'http://localhost').pathname, JSON.parse(String(init?.body))])
}

beforeEach(() => {
    localStorage.clear()
    clearTokens()
    signTransaction.mockReset()
    signTransaction.mockImplementation(async (xdr: string, networkPassphrase: string) => {
        const tx = new Transaction(xdr, networkPassphrase)
        tx.sign(wallet)
        return tx.toXDR()
    })
})

describe('login', () => {
    it('has the wallet sign the challenge and stores the tokens', async () => {
        const challenge = challengeFor()
        const requests = stubServer({ '/api/auth/wallet/challenge': [200, challenge], '/api/auth/wallet/login': [200, tokensFor(address)] })
        const onWalletPrompt = vi.fn()

        await login(address, onWalletPrompt)

        expect(onWalletPrompt).toHaveBeenCalledOnce()
        const [first, second] = requests()
        expect(first).toEqual(['/api/auth/wallet/challenge', { address }])
        expect(second[0]).toBe('/api/auth/wallet/login')
        const signed = (second[1] as { transaction: string }).transaction
        expect(WebAuth.verifyChallengeTxSigners(signed, server.publicKey(), Networks.TESTNET, [address], 'orbit.example', 'orbit.example')).toEqual([address])
        expect(getRefreshToken()).toBe(`refresh-${address}`)
    })

    it('asks the wallet once when two parts of the app sign in together', async () => {
        stubServer({ '/api/auth/wallet/challenge': [200, challengeFor()], '/api/auth/wallet/login': [200, tokensFor(address)] })
        await Promise.all([login(address), login(address)])
        expect(signTransaction).toHaveBeenCalledOnce()
    })

    it('keeps a session that is still valid', async () => {
        const requests = stubServer({})
        setTokens(tokensFor(address))
        await login(address)
        expect(requests()).toEqual([])
        expect(signTransaction).not.toHaveBeenCalled()
    })

    it('renews an expired session without asking the wallet', async () => {
        setTokens(tokensFor(address, -1))
        stubServer({ '/api/auth/refresh': [200, { ...tokensFor(address), refreshToken: 'renewed' }] })
        await login(address)
        expect(getRefreshToken()).toBe('renewed')
        expect(signTransaction).not.toHaveBeenCalled()
    })

    it('renews once when several requests need it together', async () => {
        setTokens(tokensFor(address, -1))
        const requests = stubServer({ '/api/auth/refresh': [200, tokensFor(address)] })
        expect(await Promise.all([refresh(), refresh(), refresh()])).toEqual([true, true, true])
        expect(requests()).toHaveLength(1)
    })

    it('asks the wallet when the old session cannot be renewed', async () => {
        setTokens(tokensFor(address, -1))
        stubServer({
            '/api/auth/refresh': [401, { code: 'UNAUTHORIZED', message: 'Invalid' }],
            '/api/auth/wallet/challenge': [200, challengeFor()],
            '/api/auth/wallet/login': [200, tokensFor(address)],
        })
        await login(address)
        expect(signTransaction).toHaveBeenCalledOnce()
    })

    it("never keeps another account's session", async () => {
        setTokens(tokensFor(Keypair.random().publicKey()))
        signTransaction.mockRejectedValue(new WalletError('declined', 'USER_DECLINED'))
        stubServer({ '/api/auth/wallet/challenge': [200, challengeFor()] })
        await expect(login(address)).rejects.toMatchObject({ code: 'USER_DECLINED' })
        expect(getAccessToken()).toBeNull()
    })

    it("passes on the server's reason", async () => {
        stubServer({ '/api/auth/wallet/challenge': [503, { code: 'SERVICE_UNAVAILABLE', message: 'JWT auth not configured (set JWT_SECRET)' }] })
        await expect(login(address)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('not configured') })
        expect(signTransaction).not.toHaveBeenCalled()
    })
})

describe('login refuses to show the wallet', () => {
    it.each([
        ['a request for another account', () => challengeFor(Keypair.random().publicKey()).transaction],
        ['text that is not a transaction', () => 'not a transaction'],
        ['a transaction that a network would accept', () =>
            new TransactionBuilder(new Account(address, '41'), { fee: '100', networkPassphrase: Networks.TESTNET })
                .addOperation(Operation.manageData({ name: 'orbit.example auth', value: 'x', source: address })).setTimeout(60).build().toXDR()],
        ['a transaction that changes the account', () =>
            new TransactionBuilder(new Account(address, '-1'), { fee: '100', networkPassphrase: Networks.TESTNET })
                .addOperation(Operation.manageData({ name: 'orbit.example auth', value: 'x', source: address }))
                .addOperation(Operation.setOptions({ masterWeight: 0 })).setTimeout(60).build().toXDR()],
    ])('%s', async (_name, transaction) => {
        stubServer({ '/api/auth/wallet/challenge': [200, { transaction: transaction(), networkPassphrase: Networks.TESTNET }] })
        await expect(login(address)).rejects.toMatchObject({ code: 'UNSAFE_CHALLENGE' })
        expect(signTransaction).not.toHaveBeenCalled()
    })

    it('a request for another network', async () => {
        stubServer({ '/api/auth/wallet/challenge': [200, challengeFor(address, Networks.PUBLIC)] })
        await expect(login(address)).rejects.toMatchObject({ code: 'WRONG_NETWORK' })
        expect(signTransaction).not.toHaveBeenCalled()
    })
})
