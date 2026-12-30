import { beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Keypair } from '@stellar/stellar-sdk'

// In @stellar/stellar-sdk v17, Keypair.prototype.sign returns Uint8Array instead of Buffer.
// In Node.js, Uint8Array.prototype.toString('base64') returns comma-separated bytes instead of base64.
// Wrapping the returned Uint8Array in Buffer preserves Uint8Array compatibility while enabling .toString('base64').
const origSign = Keypair.prototype.sign
Keypair.prototype.sign = function(data: any) {
    const res = origSign.call(this, data)
    return Buffer.from(res.buffer, res.byteOffset, res.byteLength) as any
}

// Each test file gets its own database. This has to happen here and not in a hook:
// services open the database while the test file is being imported, and would
// otherwise read and write the developer's own ./data/portfolio.db.
const testDir = mkdtempSync(join(tmpdir(), 'orbit-tests-'))
process.env.DB_PATH = join(testDir, 'test.db')

beforeAll(() => {
    if (process.env.DEBUG !== 'true') {
        vi.spyOn(console, 'log').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    }
})

afterAll(() => {
    vi.restoreAllMocks()
    // Windows may still hold the SQLite file open; the directory is disposable.
    try { rmSync(testDir, { recursive: true, force: true }) } catch { /* ignore */ }
})
