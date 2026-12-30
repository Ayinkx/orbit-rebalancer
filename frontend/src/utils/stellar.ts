declare global {
    interface Window {
        /** Set by the Freighter extension. Its functions are in @stellar/varial-sdk. */
        freighter?: boolean
        rabet?: {
            connect(): Promise<{ publicKey?: string }>
            sign(xdr: string, network: 'mainnet' | 'testnet'): Promise<{ xdr?: string }>
            disconnect?: () => Promise<unknown>
        }
        xBullSDK?: {
            getAddress(): Promise<{ address?: string; error?: { message: string } }>
            signTransaction(params: {
                xdr: string
                opts?: { networkPassphrase?: string; address?: string }
            }): Promise<{ signedTxXdr?: string; error?: { message: string } }>
            getNetwork?: () => Promise<{ networkPassphrase?: string; error?: { message: string } }>
        }
        hanaWallet?: {
            stellar?: {
                getPublicKey(): Promise<string>
                signTransaction(params: {
                    xdr: string
                    accountToSign?: string
                    networkPassphrase?: string
                }): Promise<string>
            }
        }
        lobstr?: {
            requestAccess(): Promise<{ publicKey: string }>
            signTransaction(xdr: string, opts?: { networkPassphrase?: string }): Promise<string>
            isConnected(): Promise<boolean>
        }
    }
}

import { walletManager } from './walletManager.js'
import { WalletType } from './walletAdapters.js'

export class StellarWallet {
    static async isWalletAvailable(): Promise<{ wallet: string; available: boolean }> {
        const adapters = walletManager.getAvailableWallets()
        if (adapters.length > 0) {
            return { wallet: adapters[0].type, available: true }
        }
        return { wallet: 'none', available: false }
    }

    static async connectWallet(walletType?: WalletType): Promise<string> {
        if (!walletType) {
            throw new Error('Wallet type must be explicitly specified. Use WalletSelector to choose a wallet.')
        }
        return walletManager.connect(walletType)
    }

    static async isConnected(): Promise<boolean> {
        return walletManager.isConnected()
    }

    static getPublicKey(): string | null {
        return walletManager.getPublicKey()
    }

    static getWalletType(): string | null {
        return walletManager.getWalletType()
    }

    static disconnect(): void {
        walletManager.disconnect()
    }
}
