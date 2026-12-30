import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FreighterAdapter, HanaAdapter, MockAdapter, RabetAdapter, WalletError, XBullAdapter } from './walletAdapters'

const TESTNET = 'Test SDF Network ; September 2015'
const PUBLIC = 'Public Global Stellar Network ; September 2015'

const freighter = vi.hoisted(() => ({
    isConnected: vi.fn(),
    isAllowed: vi.fn(),
    requestAccess: vi.fn(),
    signTransaction: vi.fn(),
}))
vi.mock('@stellar/varial-sdk', () => ({ default: freighter }))

/** Reads the code of the WalletError a call ends in. */
async function errorCode(call: Promise<unknown>): Promise<string> {
    const error = await call.then(() => null, (e: unknown) => e)
    expect(error).toBeInstanceOf(WalletError)
    return (error as WalletError).code
}

beforeEach(() => localStorage.clear())

afterEach(() => {
    vi.resetAllMocks()
    delete window.freighter
    delete window.rabet
    delete window.xBullSDK
    delete window.hanaWallet
})

describe('FreighterAdapter', () => {
    it('finds an extension that only answers when asked, with one question at a time', async () => {
        freighter.isConnected.mockResolvedValue({ isConnected: true })
        const adapter = new FreighterAdapter()
        expect(adapter.isAvailable()).toBe(false)
        expect(await Promise.all([adapter.detect(), adapter.detect()])).toEqual([true, true])
        expect(freighter.isConnected).toHaveBeenCalledOnce()
        expect(adapter.isAvailable()).toBe(true)
    })

    it('can be found later, after the user installs it', async () => {
        const adapter = new FreighterAdapter()
        freighter.isConnected.mockResolvedValueOnce({ isConnected: false })
        expect(await errorCode(adapter.connect())).toBe('WALLET_NOT_INSTALLED')
        freighter.isConnected.mockResolvedValueOnce({ isConnected: true })
        expect(await adapter.detect()).toBe(true)
    })

    it('connects and signs with the given network and account', async () => {
        window.freighter = true
        freighter.requestAccess.mockResolvedValue({ address: 'GFREIGHTER' })
        freighter.signTransaction.mockResolvedValue({ signedTxXdr: 'signed', signerAddress: 'GFREIGHTER' })
        const adapter = new FreighterAdapter()

        expect(await adapter.connect()).toBe('GFREIGHTER')
        expect(await adapter.signTransaction('xdr', TESTNET, 'GFREIGHTER')).toBe('signed')
        expect(freighter.signTransaction).toHaveBeenCalledWith('xdr', { networkPassphrase: TESTNET, address: 'GFREIGHTER' })
    })

    it('reports errors that Freighter returns instead of throwing', async () => {
        window.freighter = true
        const error = { code: -4, message: 'The user rejected this request.' }
        freighter.requestAccess.mockResolvedValue({ address: '', error })
        freighter.signTransaction.mockResolvedValue({ signedTxXdr: '', signerAddress: '', error })
        const adapter = new FreighterAdapter()
        expect(await errorCode(adapter.connect())).toBe('USER_DECLINED')
        expect(await errorCode(adapter.signTransaction('xdr', TESTNET))).toBe('USER_DECLINED')
    })

    it('stays connected only while the user allows this site', async () => {
        window.freighter = true
        const adapter = new FreighterAdapter()
        freighter.isAllowed.mockResolvedValueOnce({ isAllowed: true }).mockResolvedValueOnce({ isAllowed: false })
        expect(await adapter.isConnected()).toBe(true)
        expect(await adapter.isConnected()).toBe(false)
    })
})

describe('RabetAdapter', () => {
    it('connects and signs on the right network', async () => {
        const sign = vi.fn().mockResolvedValue({ xdr: 'signed' })
        window.rabet = { connect: vi.fn().mockResolvedValue({ publicKey: 'GRABET' }), sign }
        const adapter = new RabetAdapter()

        expect(await adapter.connect()).toBe('GRABET')
        expect(await adapter.signTransaction('xdr', TESTNET)).toBe('signed')
        expect(await adapter.signTransaction('xdr', PUBLIC)).toBe('signed')
        expect(sign.mock.calls).toEqual([['xdr', 'testnet'], ['xdr', 'mainnet']])
    })

    it.each([[{ error: 'User rejected the request' }], ['User cancelled'], [new Error('user declined')]])(
        'understands a refusal sent as %j', async (reason) => {
            window.rabet = { connect: vi.fn().mockRejectedValue(reason), sign: vi.fn() }
            expect(await errorCode(new RabetAdapter().connect())).toBe('USER_DECLINED')
        })
})

describe('XBullAdapter', () => {
    it('connects and signs with the given network and account', async () => {
        const signTransaction = vi.fn().mockResolvedValue({ signedTxXdr: 'signed' })
        window.xBullSDK = { getAddress: vi.fn().mockResolvedValue({ address: 'GXBULL' }), signTransaction }
        const adapter = new XBullAdapter()

        expect(await adapter.connect()).toBe('GXBULL')
        expect(await adapter.signTransaction('xdr', TESTNET, 'GXBULL')).toBe('signed')
        expect(signTransaction).toHaveBeenCalledWith({ xdr: 'xdr', opts: { networkPassphrase: TESTNET, address: 'GXBULL' } })
    })

    it('reports errors that xBull returns instead of throwing', async () => {
        window.xBullSDK = {
            getAddress: vi.fn().mockResolvedValue({ error: { code: -4, message: 'The user rejected this request.' } }),
            signTransaction: vi.fn(),
        }
        expect(await errorCode(new XBullAdapter().connect())).toBe('USER_DECLINED')
    })
})

describe('HanaAdapter', () => {
    it('connects and signs with the given network and account', async () => {
        const signTransaction = vi.fn().mockResolvedValue('signed')
        window.hanaWallet = { stellar: { getPublicKey: vi.fn().mockResolvedValue('GHANA'), signTransaction } }
        const adapter = new HanaAdapter()

        expect(await adapter.connect()).toBe('GHANA')
        expect(await adapter.signTransaction('xdr', TESTNET, 'GHANA')).toBe('signed')
        expect(signTransaction).toHaveBeenCalledWith({ xdr: 'xdr', networkPassphrase: TESTNET, accountToSign: 'GHANA' })
    })
})

describe('every browser wallet', () => {
    it.each([new RabetAdapter(), new XBullAdapter(), new HanaAdapter()])('$name says when it is not installed', async (adapter) => {
        expect(adapter.isAvailable()).toBe(false)
        expect(await adapter.isConnected()).toBe(false)
        expect(await errorCode(adapter.connect())).toBe('WALLET_NOT_INSTALLED')
        expect(await errorCode(adapter.signTransaction('xdr', TESTNET))).toBe('WALLET_NOT_INSTALLED')
    })

    it('is remembered only as the wallet the user connected', async () => {
        window.rabet = { connect: vi.fn(), sign: vi.fn() }
        localStorage.setItem('wallet_type', 'rabet')
        expect(await new RabetAdapter().isConnected()).toBe(true)
        localStorage.setItem('wallet_type', 'hana')
        expect(await new RabetAdapter().isConnected()).toBe(false)
    })
})

describe('MockAdapter', () => {
    it('is not offered outside end-to-end runs', () => {
        expect(new MockAdapter().isAvailable()).toBe(false)
    })
})
