/**
 * Sign-in with a Stellar wallet.
 *
 * Browser wallets sign transactions, not arbitrary text, so the challenge is a
 * transaction built the way SEP-10 (Stellar Web Authentication) describes. Its
 * sequence number is 0, which no network accepts: signing it proves who owns the
 * account and can never move funds.
 *
 * The server signs every challenge, so it can recognize its own challenges
 * without storing them, and any backend instance can finish a sign-in that
 * another one started. Only challenges that were already used are remembered.
 *
 * Limit: the account's own (master) key must sign. Accounts that disabled it in
 * favour of other signers cannot sign in this way.
 */
import { hkdfSync } from 'node:crypto'
import { Keypair, Networks, Transaction, WebAuth } from '@stellar/stellar-sdk'
import { resolveWalletLoginDomain } from '../config/walletLogin.js'
import { recordAuthSecurityEvent } from '../observability/metrics.js'
import { logAudit } from '../utils/logger.js'
import { tokenRevocationService } from './tokenRevocation.js'
import { authorizationContext, recordWalletAuthorization } from './walletAuthorization.js'
import { recordFailedSignature } from './walletSignatureService.js'

export const WALLET_CHALLENGE_TTL_SEC = 300

export type WalletLoginErrorCode =
    | 'INVALID_CHALLENGE'
    | 'CHALLENGE_EXPIRED'
    | 'CHALLENGE_ALREADY_USED'
    | 'WRONG_NETWORK'
    | 'INVALID_SIGNATURE'

export class WalletLoginError extends Error {
    constructor(public readonly code: WalletLoginErrorCode, message: string) {
        super(message)
        this.name = 'WalletLoginError'
    }
}

export interface WalletLoginChallenge {
    /** Challenge transaction for the wallet to sign, base64 XDR. */
    transaction: string
    networkPassphrase: string
    /** Account that signed the challenge for the server. */
    serverPublicKey: string
    /** Domain the wallet shows to the user. */
    domain: string
    /** Unix time in seconds. */
    expiresAt: number
}

function networkPassphrase(): string {
    const network = (process.env.STELLAR_NETWORK || 'testnet').trim().toLowerCase()
    return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET
}

/**
 * The key that signs challenges. It is derived from JWT_SECRET, so there is no
 * second secret to manage and all instances share it. It never holds funds.
 */
function challengeKeypair(): Keypair {
    const seed = hkdfSync('sha256', process.env.JWT_SECRET ?? '', 'orbit-rebalancer', 'wallet-login-challenge-v1', 32)
    return Keypair.fromRawEd25519Seed(Buffer.from(seed))
}

export function issueWalletLoginChallenge(address: string): WalletLoginChallenge {
    const server = challengeKeypair()
    const passphrase = networkPassphrase()
    const domain = resolveWalletLoginDomain()
    const transaction = WebAuth.buildChallengeTx(server, address, domain, WALLET_CHALLENGE_TTL_SEC, passphrase, domain)
    const tx = new Transaction(transaction, passphrase)
    recordWalletAuthorization('wallet_transaction', authorizationContext(address, tx.hash().toString()), 'pending', 'challenge_issued')
    return {
        transaction,
        networkPassphrase: passphrase,
        serverPublicKey: server.publicKey(),
        domain,
        expiresAt: Number(tx.timeBounds!.maxTime),
    }
}

/** Reads a challenge this server issued. Throws when it is not one, or is too old. */
function readOwnChallenge(signedTransaction: string): { address: string; tx: Transaction } {
    const domain = resolveWalletLoginDomain()
    try {
        const { clientAccountID, tx } = WebAuth.readChallengeTx(
            signedTransaction, challengeKeypair().publicKey(), networkPassphrase(), domain, domain,
        )
        // The SDK allows five extra minutes for clock drift. The server checks its
        // own clock here, so it can be exact.
        if (Number(tx.timeBounds!.maxTime) >= Math.floor(Date.now() / 1000)) {
            return { address: clientAccountID, tx }
        }
    } catch (error) {
        if (!(error instanceof Error && /expired/i.test(error.message))) {
            recordAuthSecurityEvent('failed_signature')
            throw new WalletLoginError('INVALID_CHALLENGE', 'This is not a sign-in request from this server. Request a new one.')
        }
    }
    recordAuthSecurityEvent('expired_challenge')
    throw new WalletLoginError('CHALLENGE_EXPIRED', 'The sign-in request expired. Request a new one.')
}

/**
 * Checks a challenge that the user's wallet signed, then issues tokens for the
 * account it names. The address comes from the challenge, never from the caller.
 */
export async function completeWalletLogin<T>(
    signedTransaction: string,
    issueTokens: (address: string) => Promise<T>,
): Promise<T> {
    const { address, tx } = readOwnChallenge(signedTransaction)
    const challengeId = tx.hash().toString()
    const context = authorizationContext(address, challengeId)

    if (!isSignedBy(address, signedTransaction)) {
        const wrongNetwork = isSignedForOtherNetwork(address, signedTransaction)
        recordWalletAuthorization('wallet_transaction', context, 'blocked', wrongNetwork ? 'wrong_network' : 'invalid_signature', { retryable: true })
        recordAuthSecurityEvent('failed_signature')
        logAudit('auth_failed_signature', { address })
        recordFailedSignature(address)
        throw wrongNetwork
            ? new WalletLoginError('WRONG_NETWORK', 'The wallet signed for a different Stellar network. Switch its network and try again.')
            : new WalletLoginError('INVALID_SIGNATURE', 'The sign-in request was not signed by this account.')
    }

    const remainingSec = Number(tx.timeBounds!.maxTime) - Math.floor(Date.now() / 1000)
    if (!(await tokenRevocationService.claimOnce(`wallet_login:${challengeId}`, remainingSec + 60))) {
        recordWalletAuthorization('wallet_transaction', context, 'blocked', 'reused_challenge', { retryable: false })
        throw new WalletLoginError('CHALLENGE_ALREADY_USED', 'This sign-in request was already used. Request a new one.')
    }

    recordWalletAuthorization('wallet_transaction', context, 'pending', 'issuing_tokens')
    try {
        const tokens = await issueTokens(address)
        recordWalletAuthorization('wallet_transaction', context, 'success', 'authorized')
        return tokens
    } catch (error) {
        recordWalletAuthorization('wallet_transaction', context, 'blocked', 'token_issuance_failed', { retryable: false })
        throw error
    }
}

/** True when the account signed, and nobody other than the account and the server did. */
function isSignedBy(address: string, signedTransaction: string): boolean {
    const domain = resolveWalletLoginDomain()
    try {
        return WebAuth.verifyChallengeTxSigners(
            signedTransaction, challengeKeypair().publicKey(), networkPassphrase(), [address], domain, domain,
        ).includes(address)
    } catch {
        return false
    }
}

function isSignedForOtherNetwork(address: string, signedTransaction: string): boolean {
    const other = networkPassphrase() === Networks.PUBLIC ? Networks.TESTNET : Networks.PUBLIC
    return WebAuth.verifyTxSignedBy(new Transaction(signedTransaction, other), address)
}
