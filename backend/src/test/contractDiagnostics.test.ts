import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StrKey } from '@stellar/stellar-sdk'

const mocks = vi.hoisted(() => ({ root: vi.fn(), getLedgerEntries: vi.fn(), config: vi.fn() }))

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
    const sdk = await importOriginal<typeof import('@stellar/stellar-sdk')>()
    class Server { root = mocks.root }
    return { ...sdk, Horizon: { ...sdk.Horizon, Server } }
})
vi.mock('../config/startupConfig.js', () => ({ validateStartupConfigOrThrow: mocks.config }))
vi.mock('../services/stellar.js', () => ({
    sorobanRpcEndpointPool: {
        call: (fn: (server: unknown) => unknown) => fn({ getLedgerEntries: mocks.getLedgerEntries }),
    },
}))
vi.mock('../utils/logger.js', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { runContractDiagnostics } from '../services/contractDiagnostics.js'

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7))

const run = (contractAddress = CONTRACT) => {
    mocks.config.mockReturnValue({
        stellarContractAddress: contractAddress,
        stellarNetwork: 'testnet',
        stellarHorizonUrl: 'https://horizon-testnet.example.org',
    })
    return runContractDiagnostics()
}

const check = (result: Awaited<ReturnType<typeof run>>, name: string) =>
    result.checks.find((entry) => entry.name === name)

describe('contract diagnostics', () => {
    beforeEach(() => {
        mocks.root.mockReset().mockResolvedValue({})
        mocks.getLedgerEntries.mockReset().mockResolvedValue({ entries: [{}] })
    })

    it('passes when the network answers and the contract instance exists', async () => {
        const result = await run()
        expect(check(result, 'network-connectivity')?.passed).toBe(true)
        expect(check(result, 'contract-exists')?.passed).toBe(true)
    })

    it('reports a contract that is not deployed', async () => {
        mocks.getLedgerEntries.mockResolvedValueOnce({ entries: [] })
        const result = await run()
        expect(check(result, 'contract-exists')).toMatchObject({
            passed: false,
            error: 'Contract not deployed or wrong address',
        })
    })

    it('reports an invalid address without asking the network', async () => {
        const result = await run('C' + 'A'.repeat(55))
        expect(check(result, 'contract-exists')).toMatchObject({ passed: false, error: 'Invalid contract address format' })
        expect(mocks.getLedgerEntries).not.toHaveBeenCalled()
    })

    it('reports an RPC failure', async () => {
        mocks.getLedgerEntries.mockRejectedValueOnce(new Error('RPC is down'))
        const result = await run()
        expect(check(result, 'contract-exists')).toMatchObject({ passed: false, error: 'RPC is down' })
    })

    it('skips the contract lookup when the network is unreachable', async () => {
        mocks.root.mockRejectedValueOnce(new Error('ECONNREFUSED'))
        const result = await run()
        expect(check(result, 'network-connectivity')?.passed).toBe(false)
        expect(check(result, 'contract-exists')?.message).toContain('Skipped')
        expect(mocks.getLedgerEntries).not.toHaveBeenCalled()
    })
})
