/** "<domain> auth" is a Stellar data entry name, which holds at most 64 bytes. */
const MAX_DOMAIN_LENGTH = 59
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

/**
 * The domain a wallet shows when it asks the user to sign in.
 *
 * WALLET_LOGIN_DOMAIN wins. Without it, the first address in CORS_ORIGINS is
 * used, because that is where the web app runs.
 */
export function resolveWalletLoginDomain(env: NodeJS.ProcessEnv = process.env): string {
    const explicit = (env.WALLET_LOGIN_DOMAIN || '').trim().toLowerCase()
    const domain = explicit || hostnameOfFirstOrigin(env.CORS_ORIGINS) || 'localhost'
    if (domain.length > MAX_DOMAIN_LENGTH || !HOSTNAME.test(domain)) {
        throw new Error(
            `WALLET_LOGIN_DOMAIN '${domain}' is invalid. Use a plain host name of at most ${MAX_DOMAIN_LENGTH} characters, such as app.example.com.`,
        )
    }
    return domain
}

function hostnameOfFirstOrigin(origins: string | undefined): string | undefined {
    for (const origin of (origins || '').split(',')) {
        try {
            const { hostname } = new URL(origin.trim())
            if (HOSTNAME.test(hostname) && hostname.length <= MAX_DOMAIN_LENGTH) return hostname
        } catch {
            // Not an address (for example "*"): try the next one.
        }
    }
    return undefined
}
