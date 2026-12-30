import { getAdapter, loadFreighterApi } from './walletAdapters'

export type StellarNetwork = 'testnet' | 'mainnet' | 'standalone' | 'futurenet' | 'unknown'

/** Human-readable network names shown in prompts, banners and announcements. */
export const NETWORK_LABELS: Record<StellarNetwork, string> = {
  testnet: 'Testnet',
  mainnet: 'Mainnet (Public)',
  standalone: 'Standalone / Sandbox',
  futurenet: 'Futurenet',
  unknown: 'Unknown',
}

export function networkLabel(network: StellarNetwork | string | null | undefined): string {
  if (!network) return NETWORK_LABELS.unknown
  return NETWORK_LABELS[network as StellarNetwork] ?? network
}

export interface NetworkDetectionResult {
  configuredNetwork: StellarNetwork
  walletNetwork: StellarNetwork | null
  mismatch: boolean
  checking: boolean
  error: string | null
  pendingWalletNetwork?: StellarNetwork | null
}

export function parseStellarNetworkPassphrase(passphrase: string): StellarNetwork {
  const lower = passphrase.toLowerCase()
  if (lower.includes('test')) return 'testnet'
  if (lower.includes('mainnet') || lower.includes('public global')) return 'mainnet'
  if (lower.includes('standalone') || lower.includes('sandbox')) return 'standalone'
  if (lower.includes('future')) return 'futurenet'
  return 'unknown'
}

export function getConfiguredNetwork(): StellarNetwork {
  if (typeof import.meta === 'undefined') return 'testnet'
  const env = import.meta.env.VITE_STELLAR_NETWORK as string | undefined
  if (!env) return 'testnet'
  const lower = env.toLowerCase()
  if (lower === 'mainnet' || lower === 'public') return 'mainnet'
  if (lower === 'testnet' || lower === 'test') return 'testnet'
  if (lower === 'standalone' || lower === 'sandbox') return 'standalone'
  if (lower === 'futurenet') return 'futurenet'
  return 'testnet'
}

const DETECTION_TIMEOUT_MS = 2000

/** Extensions that were switched off after the page loaded never answer. */
function giveUpLater(): Promise<null> {
  return new Promise((resolve) => setTimeout(() => resolve(null), DETECTION_TIMEOUT_MS))
}

async function readNetwork(
  read: () => Promise<{ networkPassphrase?: string } | null>,
): Promise<StellarNetwork | null> {
  try {
    const details = await Promise.race([read(), giveUpLater()])
    return details?.networkPassphrase ? parseStellarNetworkPassphrase(details.networkPassphrase) : null
  } catch {
    return null
  }
}

export async function detectFreighterNetwork(): Promise<StellarNetwork | null> {
  if (!getAdapter('freighter')?.isAvailable()) return null
  return readNetwork(async () => (await loadFreighterApi()).getNetworkDetails())
}

export async function detectXbullNetwork(): Promise<StellarNetwork | null> {
  const getNetwork = typeof window === 'undefined' ? undefined : window.xBullSDK?.getNetwork
  return getNetwork ? readNetwork(() => getNetwork.call(window.xBullSDK)) : null
}

/**
 * The network the wallet is on, or null when it cannot tell. Rabet and Hana have
 * no way to ask, so with those a wrong network shows up when they sign.
 */
export async function detectWalletNetwork(walletType?: string): Promise<StellarNetwork | null> {
  if (walletType === 'freighter' || !walletType) {
    const freighter = await detectFreighterNetwork()
    if (freighter) return freighter
  }
  if (walletType === 'xbull' || !walletType) {
    return detectXbullNetwork()
  }
  return null
}
