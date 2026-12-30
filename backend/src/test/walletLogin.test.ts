import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type Express } from 'express'
import request from 'supertest'
import { Account, Keypair, Networks, Operation, Transaction, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk'
import { authRouter } from '../api/authRoutes.js'
import { resolveWalletLoginDomain } from '../config/walletLogin.js'
import { verifyAccessToken } from '../services/authService.js'
import { completeWalletLogin, issueWalletLoginChallenge, WALLET_CHALLENGE_TTL_SEC } from '../services/walletLoginService.js'
import { tokenRevocationService } from '../services/tokenRevocation.js'

const envBackup = { ...process.env }
let app: Express

function sign(transaction: string, signer: Keypair, passphrase: string = Networks.TESTNET): string {
    const tx = new Transaction(transaction, passphrase)
    tx.sign(signer)
    return tx.toXDR()
}

async function challenge(address: string) {
    const res = await request(app).post('/api/auth/wallet/challenge').send({ address })
    expect(res.status).toBe(200)
    return res.body.data as ReturnType<typeof issueWalletLoginChallenge>
}

const login = (transaction: string) => request(app).post('/api/auth/wallet/login').send({ transaction })

beforeEach(() => {
    process.env = {
        ...envBackup,
        JWT_SECRET: 'wallet-login-test-secret-at-least-32-chars',
        STELLAR_NETWORK: 'testnet',
        WALLET_LOGIN_DOMAIN: 'orbit.example',
    }
    tokenRevocationService._resetForTest()
    app = express()
    app.use(express.json())
    app.use('/api/auth', authRouter)
})

afterEach(() => {
    vi.useRealTimers()
    process.env = { ...envBackup }
})

describe('wallet sign-in', () => {
    it('signs the owner in and issues tokens for the account in the challenge', async () => {
        const wallet = Keypair.random()
        const { transaction } = await challenge(wallet.publicKey())

        const res = await login(sign(transaction, wallet))

        expect(res.status).toBe(200)
        expect(res.body.data.refreshToken).toBeTruthy()
        expect(verifyAccessToken(res.body.data.accessToken)?.sub).toBe(wallet.publicKey())
    })

    it('issues a transaction that no network can execute', async () => {
        const wallet = Keypair.random()
        const issued = await challenge(wallet.publicKey())
        const tx = new Transaction(issued.transaction, issued.networkPassphrase)

        expect(tx.sequence).toBe('0')
        expect(tx.source).toBe(issued.serverPublicKey)
        expect(tx.operations.map((op) => op.type)).toEqual(['manageData', 'manageData'])
        expect((tx.operations[0] as Operation.ManageData).name).toBe('orbit.example auth')
        expect(issued.expiresAt).toBe(Number(tx.timeBounds!.maxTime))
    })

    it('uses the network from STELLAR_NETWORK', async () => {
        process.env.STELLAR_NETWORK = 'mainnet'
        const wallet = Keypair.random()
        const { transaction, networkPassphrase } = await challenge(wallet.publicKey())
        expect(networkPassphrase).toBe(Networks.PUBLIC)
        expect((await login(sign(transaction, wallet, Networks.PUBLIC))).status).toBe(200)
    })

    it.each(['', 'not-an-address', Keypair.random().secret().replace(/^S/, 'G'), 'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAACJUQ'])(
        'refuses to start for the address "%s"', async (address) => {
            const res = await request(app).post('/api/auth/wallet/challenge').send({ address })
            expect(res.status).toBe(400)
            expect(res.body.error.code).toBe('VALIDATION_ERROR')
        })

    it('answers 503 when sign-in is off', async () => {
        const wallet = Keypair.random()
        const signed = sign((await challenge(wallet.publicKey())).transaction, wallet)
        delete process.env.JWT_SECRET
        expect((await request(app).post('/api/auth/wallet/challenge').send({ address: wallet.publicKey() })).status).toBe(503)
        expect((await login(signed)).status).toBe(503)
    })
})

describe('wallet sign-in refusals', () => {
    it('refuses a challenge that nobody signed', async () => {
        const res = await login((await challenge(Keypair.random().publicKey())).transaction)
        expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_SIGNATURE'])
    })

    it('refuses a challenge signed by another account', async () => {
        const res = await login(sign((await challenge(Keypair.random().publicKey())).transaction, Keypair.random()))
        expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_SIGNATURE'])
    })

    it('refuses a challenge with an extra signature', async () => {
        const wallet = Keypair.random()
        const signed = sign((await challenge(wallet.publicKey())).transaction, wallet)
        const res = await login(sign(signed, Keypair.random()))
        expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_SIGNATURE'])
    })

    it('says so when the wallet signed for the other network', async () => {
        const wallet = Keypair.random()
        const { transaction } = await challenge(wallet.publicKey())
        const other = new Transaction(transaction, Networks.PUBLIC)
        other.sign(wallet)
        const res = await login(other.toXDR())
        expect([res.status, res.body.error.code]).toEqual([401, 'WRONG_NETWORK'])
    })

    it('accepts each challenge once, even when two requests race', async () => {
        const wallet = Keypair.random()
        const signed = sign((await challenge(wallet.publicKey())).transaction, wallet)
        const results = await Promise.all([login(signed), login(signed), login(signed)])
        expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401])
        expect((await login(signed)).body.error.code).toBe('CHALLENGE_ALREADY_USED')
    })

    it('lets the user try again after a wrong signature', async () => {
        const wallet = Keypair.random()
        const { transaction } = await challenge(wallet.publicKey())
        expect((await login(sign(transaction, Keypair.random()))).status).toBe(401)
        expect((await login(sign(transaction, wallet))).status).toBe(200)
    })

    it('refuses an expired challenge as soon as it expires', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const wallet = Keypair.random()
        const signed = sign(issueWalletLoginChallenge(wallet.publicKey()).transaction, wallet)
        const issue = vi.fn(async () => 'tokens')

        vi.setSystemTime(Date.now() + (WALLET_CHALLENGE_TTL_SEC + 2) * 1000)
        await expect(completeWalletLogin(signed, issue)).rejects.toMatchObject({ code: 'CHALLENGE_EXPIRED' })

        vi.setSystemTime(Date.now() + 3600 * 1000)
        await expect(completeWalletLogin(signed, issue)).rejects.toMatchObject({ code: 'CHALLENGE_EXPIRED' })
        expect(issue).not.toHaveBeenCalled()
    })

    it('refuses a challenge that another server built', async () => {
        const wallet = Keypair.random()
        const forged = WebAuth.buildChallengeTx(Keypair.random(), wallet.publicKey(), 'orbit.example', 300, Networks.TESTNET, 'orbit.example')
        const res = await login(sign(forged, wallet))
        expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_CHALLENGE'])
    })

    it('refuses a challenge issued for another domain', async () => {
        const wallet = Keypair.random()
        const signed = sign((await challenge(wallet.publicKey())).transaction, wallet)
        process.env.WALLET_LOGIN_DOMAIN = 'other.example'
        expect((await login(signed)).body.error.code).toBe('INVALID_CHALLENGE')
    })

    it('refuses an ordinary transaction signed by the account', async () => {
        const wallet = Keypair.random()
        const tx = new TransactionBuilder(new Account(wallet.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
            .addOperation(Operation.manageData({ name: 'orbit.example auth', value: 'x' })).setTimeout(60).build()
        tx.sign(wallet)
        expect((await login(tx.toXDR())).body.error.code).toBe('INVALID_CHALLENGE')
    })

    it.each(['garbage', 'AAAA', 'A'.repeat(4000)])('refuses text that is not a transaction', async (text) => {
        const res = await login(text)
        expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_CHALLENGE'])
    })
})

describe('resolveWalletLoginDomain', () => {
    it.each([
        [{ WALLET_LOGIN_DOMAIN: 'App.Example.com' }, 'app.example.com'],
        [{ CORS_ORIGINS: 'https://app.example.com,https://b.example' }, 'app.example.com'],
        [{ CORS_ORIGINS: '*, http://localhost:3000' }, 'localhost'],
        [{}, 'localhost'],
    ])('reads %j as %s', (env, expected) => {
        expect(resolveWalletLoginDomain(env as NodeJS.ProcessEnv)).toBe(expected)
    })

    it.each(['https://app.example.com', 'app example', '-bad.example', `${'a'.repeat(60)}.com`])('rejects "%s"', (domain) => {
        expect(() => resolveWalletLoginDomain({ WALLET_LOGIN_DOMAIN: domain } as NodeJS.ProcessEnv)).toThrow(/WALLET_LOGIN_DOMAIN/)
    })
})
