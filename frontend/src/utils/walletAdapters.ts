/**
 * Wallet adapter implementations for Orbit Rebalancer.
 * 
 * Supported wallets: Freighter, Rabet, xBull, Hana, Mock (E2E)
 * 
 * For user-facing troubleshooting, see: docs/WALLET_TROUBLESHOOTING.md
 * For error codes and their meanings, see the "Error codes reference" table in that doc.
 * 
 * When adding a new wallet:
 * 1. Implement the WalletAdapter interface
 * 2. Add to walletAdapters array
 * 3. Update docs/WALLET_TROUBLESHOOTING.md with wallet-specific quirks
 */

const PUBLIC_NETWORK_PASSPHRASE = 'Public Global Stellar Network ; September 2015'
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015'

export type WalletType = 'freighter' | 'rabet' | 'xbull' | 'hana' | 'mock'

export interface WalletAdapter {
    readonly name: string
    readonly type: WalletType
    isAvailable(): boolean
    connect(): Promise<string>
    isConnected(): Promise<boolean>
    disconnect(): Promise<void>
    /**
     * Asks the extension whether it is there, for wallets that leave no reliable
     * trace on the page. Afterwards isAvailable() gives the answer.
     */
    detect?(): Promise<boolean>
    /** Returns the signed transaction. `address` is the account that must sign. */
    signTransaction(xdr: string, networkPassphrase?: string, address?: string): Promise<string>
    switchNetwork?(network: string): Promise<void>
}

export class WalletError extends Error {
    constructor(
        message: string,
        public readonly code: string,
        public readonly walletType?: WalletType
    ) {
        super(message)
        this.name = 'WalletError'
    }
}

/** Wallets reject with an Error, a string, or an object such as { code, message }. */
function errorMessage(error: unknown): string {
    if (typeof error === 'string') return error
    const { message, error: nested } = (error ?? {}) as { message?: unknown; error?: unknown }
    if (typeof message === 'string') return message
    return typeof nested === 'string' ? nested : ''
}

function normalizeError(error: unknown, walletType: WalletType): WalletError {
    if (error instanceof WalletError) return error
    const message = errorMessage(error)
    const msg = message.toLowerCase()

    if (msg.includes('user') && (msg.includes('declined') || msg.includes('rejected') || msg.includes('cancel'))) {
        return new WalletError('The request was declined in the wallet', 'USER_DECLINED', walletType)
    }

    if (msg.includes('not installed') || msg.includes('not found') || msg.includes('unavailable')) {
        return new WalletError(`${walletType} wallet is not installed`, 'WALLET_NOT_INSTALLED', walletType)
    }

    if (msg.includes('network') || msg.includes('networkpassphrase')) {
        return new WalletError('Network mismatch. Please check your wallet network settings', 'NETWORK_MISMATCH', walletType)
    }

    if (msg.includes('timeout') || msg.includes('timed out')) {
        return new WalletError('Connection timed out. Please try again', 'TIMEOUT', walletType)
    }

    if (msg.includes('popup') || msg.includes('blocked')) {
        return new WalletError('Popup was blocked by your browser. Please allow popups for this site and try again.', 'POPUP_BLOCKED', walletType)
    }

    return new WalletError(message || 'Wallet connection failed', 'UNKNOWN_ERROR', walletType)
}

/**
 * Freighter's official package, loaded when it is first needed. It was called
 * @stellar/freighter-api before the wallet's new name, Varial, and talks to the
 * extension the same way. It is CommonJS, so only the default export is reliable.
 */
export async function loadFreighterApi() {
    return (await import('@stellar/varial-sdk')).default
}

/** True while the page remembers this wallet as the one the user connected. */
function isRemembered(walletType: WalletType): boolean {
    return localStorage.getItem('wallet_type') === walletType
}

export class FreighterAdapter implements WalletAdapter {
    readonly name = 'Freighter'
    readonly type: WalletType = 'freighter'
    private answered = false
    private probe: Promise<boolean> | null = null

    isAvailable(): boolean {
        return typeof window !== 'undefined' && (Boolean(window.freighter) || this.answered)
    }

    async detect(): Promise<boolean> {
        if (this.isAvailable()) return true
        // The package waits two seconds for an answer, so share one question.
        this.probe ??= loadFreighterApi()
            .then((freighter) => freighter.isConnected())
            .then((result) => (this.answered = Boolean(result.isConnected)))
            .catch(() => false)
            .finally(() => {
                this.probe = null
            })
        return this.probe
    }

    async connect(): Promise<string> {
        if (!(await this.detect())) {
            throw new WalletError('Freighter wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const { address, error } = await (await loadFreighterApi()).requestAccess()
            if (error) throw error
            if (!address) throw new Error('No public key returned')
            return address
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }

    async isConnected(): Promise<boolean> {
        if (!(await this.detect())) return false
        try {
            return (await (await loadFreighterApi()).isAllowed()).isAllowed
        } catch {
            return false
        }
    }

    async disconnect(): Promise<void> {
    }

    async signTransaction(xdr: string, networkPassphrase?: string, address?: string): Promise<string> {
        if (!(await this.detect())) {
            throw new WalletError('Freighter wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const freighter = await loadFreighterApi()
            const { signedTxXdr, error } = await freighter.signTransaction(xdr, { networkPassphrase, address })
            if (error) throw error
            if (!signedTxXdr) throw new Error('No signed transaction returned')
            return signedTxXdr
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }
}

export class RabetAdapter implements WalletAdapter {
    readonly name = 'Rabet'
    readonly type: WalletType = 'rabet'

    isAvailable(): boolean {
        return typeof window !== 'undefined' && Boolean(window.rabet)
    }

    async connect(): Promise<string> {
        if (!window.rabet) {
            throw new WalletError('Rabet wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const { publicKey } = await window.rabet.connect()
            if (!publicKey) throw new Error('No public key returned')
            return publicKey
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }

    async isConnected(): Promise<boolean> {
        return this.isAvailable() && isRemembered(this.type)
    }

    async disconnect(): Promise<void> {
        await window.rabet?.disconnect?.()
    }

    async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
        if (!window.rabet) {
            throw new WalletError('Rabet wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const network = networkPassphrase === PUBLIC_NETWORK_PASSPHRASE ? 'mainnet' : 'testnet'
            const { xdr: signedXdr } = await window.rabet.sign(xdr, network)
            if (!signedXdr) throw new Error('No signed transaction returned')
            return signedXdr
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }
}

export class XBullAdapter implements WalletAdapter {
    readonly name = 'xBull'
    readonly type: WalletType = 'xbull'

    isAvailable(): boolean {
        return typeof window !== 'undefined' && Boolean(window.xBullSDK)
    }

    async connect(): Promise<string> {
        if (!window.xBullSDK) {
            throw new WalletError('xBull wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const { address, error } = await window.xBullSDK.getAddress()
            if (error) throw error
            if (!address) throw new Error('No public key returned')
            return address
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }

    async isConnected(): Promise<boolean> {
        return this.isAvailable() && isRemembered(this.type)
    }

    async disconnect(): Promise<void> {
    }

    async signTransaction(xdr: string, networkPassphrase?: string, address?: string): Promise<string> {
        if (!window.xBullSDK) {
            throw new WalletError('xBull wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const { signedTxXdr, error } = await window.xBullSDK.signTransaction({
                xdr,
                opts: { networkPassphrase, address },
            })
            if (error) throw error
            if (!signedTxXdr) throw new Error('No signed transaction returned')
            return signedTxXdr
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }
}

export class HanaAdapter implements WalletAdapter {
    readonly name = 'Hana'
    readonly type: WalletType = 'hana'

    isAvailable(): boolean {
        return typeof window !== 'undefined' && Boolean(window.hanaWallet?.stellar)
    }

    async connect(): Promise<string> {
        const hana = window.hanaWallet?.stellar
        if (!hana) {
            throw new WalletError('Hana wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const publicKey = await hana.getPublicKey()
            if (!publicKey) throw new Error('No public key returned')
            return publicKey
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }

    async isConnected(): Promise<boolean> {
        return this.isAvailable() && isRemembered(this.type)
    }

    async disconnect(): Promise<void> {
    }

    async signTransaction(xdr: string, networkPassphrase?: string, address?: string): Promise<string> {
        const hana = window.hanaWallet?.stellar
        if (!hana) {
            throw new WalletError('Hana wallet is not installed', 'WALLET_NOT_INSTALLED', this.type)
        }

        try {
            const signedXdr = await hana.signTransaction({ xdr, networkPassphrase, accountToSign: address })
            if (!signedXdr) throw new Error('No signed transaction returned')
            return signedXdr
        } catch (error) {
            throw normalizeError(error, this.type)
        }
    }
}

/** A test wallet with a fixed, publicly known key. It only exists in end-to-end runs. */
export class MockAdapter implements WalletAdapter {
    readonly name = 'Mock Wallet (Test)'
    readonly type: WalletType = 'mock'

    private async keypair() {
        const { Keypair } = await import('@stellar/stellar-sdk')
        return Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(7))
    }

    isAvailable(): boolean {
        return import.meta.env.VITE_E2E_MOCK_WALLET === 'true'
    }

    async connect(): Promise<string> {
        return (await this.keypair()).publicKey()
    }

    async isConnected(): Promise<boolean> {
        return isRemembered(this.type)
    }

    async disconnect(): Promise<void> {
    }

    async signTransaction(xdr: string, networkPassphrase = TESTNET_PASSPHRASE): Promise<string> {
        const { Transaction } = await import('@stellar/stellar-sdk')
        const tx = new Transaction(xdr, networkPassphrase)
        tx.sign(await this.keypair())
        return tx.toXDR()
    }
}

export const walletAdapters: WalletAdapter[] = [
    new FreighterAdapter(),
    new RabetAdapter(),
    new XBullAdapter(),
    new HanaAdapter(),

]

// Add the mock adapter if we're in E2E mode
if (import.meta.env.VITE_E2E_MOCK_WALLET === 'true') {
    walletAdapters.push(new MockAdapter());
}

export function getAdapter(type: WalletType): WalletAdapter | null {
    return walletAdapters.find(a => a.type === type) || null
}

/**
 * The wallets known to be installed right now. Wallets that have to be asked are
 * asked in the background, so a later call can include them.
 */
export function getAvailableAdapters(): WalletAdapter[] {
    walletAdapters.forEach(a => {
        if (!a.isAvailable()) void a.detect?.()
    })
    return walletAdapters.filter(a => a.isAvailable())
}
