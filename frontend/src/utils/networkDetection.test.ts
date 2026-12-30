import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  detectWalletNetwork,
  parseStellarNetworkPassphrase,
  getConfiguredNetwork,
} from './networkDetection'

describe('networkDetection', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('parseStellarNetworkPassphrase', () => {
    it('detects testnet from passphrase', () => {
      expect(parseStellarNetworkPassphrase('Test SDF Network ; September 2015')).toBe('testnet')
    })

    it('detects mainnet from passphrase', () => {
      expect(parseStellarNetworkPassphrase('Public Global Stellar Network ; September 2015')).toBe('mainnet')
    })

    it('detects standalone from passphrase', () => {
      expect(parseStellarNetworkPassphrase('Standalone Network ; February 2017')).toBe('standalone')
    })

    it('detects futurenet from passphrase', () => {
      expect(parseStellarNetworkPassphrase('Future Network ; October 2022')).toBe('futurenet')
    })

    it('returns unknown for unrecognized passphrase', () => {
      expect(parseStellarNetworkPassphrase('Custom Network')).toBe('unknown')
    })
  })

  describe('getConfiguredNetwork', () => {
    it('returns testnet by default', () => {
      expect(getConfiguredNetwork()).toBe('testnet')
    })
  })

  describe('detectWalletNetwork', () => {
    it('reads the network from xBull', async () => {
      vi.stubGlobal('window', {
        xBullSDK: { getNetwork: async () => ({ networkPassphrase: 'Public Global Stellar Network ; September 2015' }) },
      })
      expect(await detectWalletNetwork('xbull')).toBe('mainnet')
    })

    it('answers null when the wallet refuses or cannot tell', async () => {
      vi.stubGlobal('window', { xBullSDK: { getNetwork: async () => ({ error: { message: 'locked' } }) }, rabet: {} })
      expect(await detectWalletNetwork('xbull')).toBeNull()
      expect(await detectWalletNetwork('rabet')).toBeNull()
      expect(await detectWalletNetwork('freighter')).toBeNull()
    })

    it('gives up on a wallet that never answers', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('window', { xBullSDK: { getNetwork: () => new Promise(() => undefined) } })
      const detected = detectWalletNetwork('xbull')
      await vi.advanceTimersByTimeAsync(2000)
      expect(await detected).toBeNull()
      vi.useRealTimers()
    })
  })
})
