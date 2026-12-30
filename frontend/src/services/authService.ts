import { getApiBaseUrl } from '../config/apiBaseUrl'
import { getConfiguredNetwork, networkLabel, parseStellarNetworkPassphrase } from '../utils/networkDetection'
import { walletManager } from '../utils/walletManager'

/**
 * Auth uses the versionless `/api/auth/*` namespace (see backend `mountApiRoutes`).
 * Paths should stay aligned with `API_CONFIG.ENDPOINTS.AUTH_*` in `config/api.ts`
 * (this module avoids importing `api.ts` to prevent a circular dependency).
 */
const STORAGE_KEY_ACCESS = 'auth_access_token'
const STORAGE_KEY_REFRESH = 'auth_refresh_token'
const STORAGE_KEY_EXPIRES = 'auth_expires_at'
const AUTH_SESSION_EXPIRED_EVENT = 'stellar-auth-session-expired'
const AUTH_SESSION_RESTORED_EVENT = 'stellar-auth-session-restored'

export interface AuthTokens {
    accessToken: string
    refreshToken: string
    expiresIn: number
    refreshExpiresIn: number
}

export interface AuthSessionEventDetail {
    message: string
    source?: string
    status?: number
    code?: string
}

function emitAuthSessionEvent(
    eventName: string,
    detail: AuthSessionEventDetail,
): void {
    if (typeof window === 'undefined') {
        return
    }

    window.dispatchEvent(new CustomEvent<AuthSessionEventDetail>(eventName, { detail }))
}

export function announceAuthSessionExpired(detail: AuthSessionEventDetail): void {
    emitAuthSessionEvent(AUTH_SESSION_EXPIRED_EVENT, detail)
}

export function announceAuthSessionRestored(detail: Partial<AuthSessionEventDetail> = {}): void {
    emitAuthSessionEvent(AUTH_SESSION_RESTORED_EVENT, {
        message: detail.message || 'Session restored.',
        source: detail.source,
        status: detail.status,
        code: detail.code,
    })
}

export function onAuthSessionExpired(
    handler: (detail: AuthSessionEventDetail) => void,
): () => void {
    if (typeof window === 'undefined') {
        return () => undefined
    }

    const listener = (event: Event) => {
        handler((event as CustomEvent<AuthSessionEventDetail>).detail)
    }

    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, listener)
    return () => window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, listener)
}

export function onAuthSessionRestored(
    handler: (detail: AuthSessionEventDetail) => void,
): () => void {
    if (typeof window === 'undefined') {
        return () => undefined
    }

    const listener = (event: Event) => {
        handler((event as CustomEvent<AuthSessionEventDetail>).detail)
    }

    window.addEventListener(AUTH_SESSION_RESTORED_EVENT, listener)
    return () => window.removeEventListener(AUTH_SESSION_RESTORED_EVENT, listener)
}

let inMemoryAccessToken: string | null = null

export function getAccessToken(): string | null {
    if (inMemoryAccessToken) return inMemoryAccessToken
    if (typeof window !== 'undefined') {
        return localStorage.getItem(STORAGE_KEY_ACCESS)
    }
    return null
}

export function getRefreshToken(): string | null {
    if (typeof window !== 'undefined') {
        return localStorage.getItem(STORAGE_KEY_REFRESH)
    }
    return null
}

export function setTokens(tokens: AuthTokens): void {
    inMemoryAccessToken = tokens.accessToken
    if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_ACCESS, tokens.accessToken)
        localStorage.setItem(STORAGE_KEY_REFRESH, tokens.refreshToken)
        const expiresAt = Date.now() + tokens.expiresIn * 1000
        localStorage.setItem(STORAGE_KEY_EXPIRES, String(expiresAt))
    }
}

export function clearTokens(): void {
    inMemoryAccessToken = null
    if (typeof window !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY_ACCESS)
        localStorage.removeItem(STORAGE_KEY_REFRESH)
        localStorage.removeItem(STORAGE_KEY_EXPIRES)
    }
}

export function isAuthenticated(): boolean {
    return Boolean(getAccessToken() || getRefreshToken())
}

/** A sign-in that failed for a reason the user can be told. */
export class SignInError extends Error {
    constructor(message: string, public readonly code: string) {
        super(message)
        this.name = 'SignInError'
    }
}

interface WalletChallenge {
    transaction: string
    networkPassphrase: string
}

async function postAuth<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${getApiBaseUrl()}/api/auth${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    })
    const envelope = await res.json().catch(() => null)
    if (!res.ok || !envelope?.data) {
        throw new SignInError(
            envelope?.error?.message || `Sign-in failed: ${res.status}`,
            envelope?.error?.code ?? 'UNKNOWN',
        )
    }
    return envelope.data
}

/** The account the stored session belongs to. The server is what verifies it. */
function getSessionAddress(): string | null {
    try {
        const payload = getAccessToken()!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
        return JSON.parse(atob(payload)).sub ?? null
    } catch {
        return null
    }
}

/** Keeps using the session this account already has, so the wallet is not asked again. */
async function resumeSession(address: string): Promise<boolean> {
    if (getSessionAddress() !== address) return false
    const expiresAt = Number(localStorage.getItem(STORAGE_KEY_EXPIRES))
    return expiresAt > Date.now() + 30_000 || refresh()
}

/**
 * Checks a sign-in request before the wallet shows it. Sequence number 0 means no
 * network accepts the transaction, so signing it cannot move funds, whatever the
 * server sent.
 */
async function assertSafeChallenge(challenge: WalletChallenge, address: string): Promise<void> {
    const serverNetwork = parseStellarNetworkPassphrase(challenge.networkPassphrase)
    const appNetwork = getConfiguredNetwork()
    if (serverNetwork !== appNetwork) {
        throw new SignInError(
            `The server uses ${networkLabel(serverNetwork)}, but this app is set to ${networkLabel(appNetwork)}.`,
            'WRONG_NETWORK',
        )
    }

    const { Transaction } = await import('@stellar/stellar-sdk')
    let safe = false
    try {
        const { sequence, operations } = new Transaction(challenge.transaction, challenge.networkPassphrase)
        safe =
            sequence === '0' &&
            operations[0]?.source === address &&
            operations.every((operation) => operation.type === 'manageData')
    } catch {
        // Not a transaction at all.
    }
    if (!safe) {
        throw new SignInError(
            'The server sent something other than a sign-in request, so your wallet was not asked to sign it.',
            'UNSAFE_CHALLENGE',
        )
    }
}

async function signIn(address: string, onWalletPrompt?: () => void): Promise<void> {
    if (await resumeSession(address)) return
    clearTokens()

    const challenge = await postAuth<WalletChallenge>('/wallet/challenge', { address })
    await assertSafeChallenge(challenge, address)
    onWalletPrompt?.()
    const transaction = await walletManager.signTransaction(challenge.transaction, challenge.networkPassphrase)
    setTokens(await postAuth<AuthTokens>('/wallet/login', { transaction }))
    announceAuthSessionRestored({
        message: 'Signed in successfully.',
        source: 'login',
    })
}

let pendingLogin: { address: string; promise: Promise<void> } | null = null

/**
 * Signs in with the connected wallet: the server sends a challenge transaction, the
 * wallet signs it, and the server answers with tokens. `onWalletPrompt` runs just
 * before the wallet asks the user. Calls made while one is running share it, so the
 * wallet never asks twice.
 */
export function login(address: string, onWalletPrompt?: () => void): Promise<void> {
    if (pendingLogin?.address === address) return pendingLogin.promise
    const promise = signIn(address, onWalletPrompt).finally(() => {
        if (pendingLogin?.promise === promise) pendingLogin = null
    })
    pendingLogin = { address, promise }
    return promise
}

let pendingRefresh: Promise<boolean> | null = null

/**
 * Renews the session. A refresh token works only once, so calls made while one is
 * running share its result.
 */
export function refresh(): Promise<boolean> {
    pendingRefresh ??= renewSession().finally(() => {
        pendingRefresh = null
    })
    return pendingRefresh
}

async function renewSession(): Promise<boolean> {
    const refreshToken = getRefreshToken()
    if (!refreshToken) return false
    const baseUrl = getApiBaseUrl()
    const res = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken })
    })
    if (!res.ok) {
        clearTokens()
        return false
    }
    const envelope = await res.json()
    const data = envelope?.data ?? envelope
    if (!data?.accessToken || !data?.refreshToken) {
        clearTokens()
        return false
    }
    setTokens({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresIn: data.expiresIn ?? 900,
        refreshExpiresIn: data.refreshExpiresIn ?? 604800
    })
    announceAuthSessionRestored({
        message: 'Session refreshed successfully.',
        source: 'refresh',
    })
    return true
}

export async function logout(address: string | null): Promise<void> {
    const baseUrl = getApiBaseUrl()
    const refreshToken = getRefreshToken()
    try {
        if (refreshToken) {
            await fetch(`${baseUrl}/api/auth/logout`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getAccessToken()}`
                },
                body: JSON.stringify({ refreshToken })
            })
        } else if (address) {
            await fetch(`${baseUrl}/api/auth/logout-all`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ address })
            })
        }
    } finally {
        clearTokens()
    }
}
