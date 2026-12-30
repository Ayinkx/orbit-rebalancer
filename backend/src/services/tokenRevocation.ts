import { Redis } from 'ioredis'
import { REDIS_URL, isRedisAvailable } from '../queue/connection.js'
import { logger } from '../utils/logger.js'
import { getRedisClientOptions } from '../config/redisConnectionOptions.js'

const REVOKED_PREFIX = 'revoked_token:'
const REVOKED_USER_PREFIX = 'revoked_user:'
const CLAIM_PREFIX = 'claimed_once:'
const REVOKED_USER_TTL_SEC = 7 * 24 * 60 * 60

class TokenRevocationService {
    private redis: Redis | null = null
    private fallbackSet: Set<string> = new Set()
    private fallbackUserSet: Set<string> = new Set()
    private claimed: Map<string, number> = new Map()
    private useRedis = false
    private initialized = false
    /** Single in-flight init promise shared by all concurrent callers. */
    private initPromise: Promise<void> | null = null

    /**
     * Initializes the revocation store: Redis with the shared failover-aware
     * options when available, otherwise a per-process in-memory fallback
     * (single-node deployments only).
     *
     * Review #1728 (round 2): `initialized` used to flip to true *before* the
     * async Redis probe completed. A concurrent `addRevokedToken()` during
     * that window saw `initialized && !useRedis`, wrote the revocation only
     * to the in-memory fallback set, and every later `isRevoked()` read went
     * to Redis — which never received it, silently losing the revocation.
     * Init is now memoized in a shared promise and `initialized` is set only
     * after the probe resolves, so concurrent callers all await the same
     * fully-initialized outcome.
     */
    async init(): Promise<void> {
        if (this.initialized) return
        this.initPromise ??= this.performInit()
        return this.initPromise
    }

    private async performInit(): Promise<void> {
        try {
            this.useRedis = await isRedisAvailable()

            if (this.useRedis) {
                this.redis = new Redis(REDIS_URL, getRedisClientOptions())
                this.redis.on('error', (err) => {
                    logger.error('[TOKEN_REVOCATION] Redis error', { error: err.message })
                })
                logger.info('[TOKEN_REVOCATION] Initialized with Redis')
            } else {
                logger.warn('[TOKEN_REVOCATION] Redis unavailable, using in-memory fallback')
            }
        } catch (err) {
            this.redis = null
            this.useRedis = false
            logger.error('[TOKEN_REVOCATION] Initialization failed, using in-memory fallback', {
                error: err instanceof Error ? err.message : String(err),
            })
        }

        this.initialized = true
    }

    private async ensureInit(): Promise<void> {
        await this.init()
    }

    async addRevokedToken(tokenHash: string, ttlSeconds: number): Promise<void> {
        await this.ensureInit()
        if (this.useRedis && this.redis) {
            const key = `${REVOKED_PREFIX}${tokenHash}`
            await this.redis.set(key, '1', 'EX', Math.max(1, Math.ceil(ttlSeconds)))
                .catch((err) => logger.error('[TOKEN_REVOCATION] Failed to store revoked token', { error: err.message }))
        } else {
            this.fallbackSet.add(tokenHash)
        }
    }

    async isRevoked(tokenHash: string): Promise<boolean> {
        await this.ensureInit()
        if (this.useRedis && this.redis) {
            try {
                const exists = await this.redis.exists(`${REVOKED_PREFIX}${tokenHash}`)
                return exists === 1
            } catch {
                return this.fallbackSet.has(tokenHash)
            }
        }
        return this.fallbackSet.has(tokenHash)
    }

    /**
     * Claims a key once. Returns true for the first caller and false for every
     * later one until the key expires. All instances share claims through Redis;
     * without Redis they are kept per process.
     */
    async claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
        await this.ensureInit()
        const now = Date.now()
        for (const [claimedKey, expiresAt] of this.claimed) {
            if (expiresAt <= now) this.claimed.delete(claimedKey)
        }
        if (this.claimed.has(key)) return false
        const ttl = Math.max(1, Math.ceil(ttlSeconds))
        this.claimed.set(key, now + ttl * 1000)

        if (this.useRedis && this.redis) {
            try {
                return (await this.redis.set(`${CLAIM_PREFIX}${key}`, '1', 'EX', ttl, 'NX')) === 'OK'
            } catch (err) {
                logger.error('[TOKEN_REVOCATION] Failed to share a claim, keeping it in this process only', {
                    error: err instanceof Error ? err.message : String(err),
                })
            }
        }
        return true
    }

    async revokeAllForUser(userAddress: string): Promise<void> {
        await this.ensureInit()
        if (this.useRedis && this.redis) {
            const key = `${REVOKED_USER_PREFIX}${userAddress}`
            await this.redis.set(key, 'all', 'EX', REVOKED_USER_TTL_SEC)
                .catch((err) => logger.error('[TOKEN_REVOCATION] Failed to revoke user', { error: err.message }))
        } else {
            this.fallbackUserSet.add(userAddress)
        }
        logger.warn('[TOKEN_REVOCATION] All sessions revoked for user', { userAddress })
    }

    async isUserRevoked(userAddress: string): Promise<boolean> {
        await this.ensureInit()
        if (this.useRedis && this.redis) {
            try {
                const exists = await this.redis.exists(`${REVOKED_USER_PREFIX}${userAddress}`)
                return exists === 1
            } catch {
                return this.fallbackUserSet.has(userAddress)
            }
        }
        return this.fallbackUserSet.has(userAddress)
    }

    async deinit(): Promise<void> {
        if (this.redis) {
            await this.redis.quit().catch(() => {})
            this.redis = null
        }
        this.initialized = false
        this.initPromise = null
    }

    _resetForTest(): void {
        this.fallbackSet.clear()
        this.fallbackUserSet.clear()
        this.claimed.clear()
        this.initialized = false
        this.initPromise = null
        this.useRedis = false
        this.redis = null
    }
}

export const tokenRevocationService = new TokenRevocationService()
