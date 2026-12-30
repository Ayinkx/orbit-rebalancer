import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Just enough of a BullMQ queue to observe scheduler registration. */
class FakeQueue {
    schedulers = new Map<string, { key: string; pattern: string; next: number; name: string }>()
    added: string[] = []

    constructor(readonly name: string) {}

    async upsertJobScheduler(id: string, { pattern }: { pattern: string }, { name }: { name: string }) {
        this.schedulers.set(id, { key: id, pattern, next: Date.now() + 60_000, name })
    }
    async getJobScheduler(id: string) { return this.schedulers.get(id) }
    async getJobSchedulers() { return [...this.schedulers.values()] }
    async removeJobScheduler(id: string) { return this.schedulers.delete(id) }
    async add(name: string) { this.added.push(name); return { id: name } }
}

const state = vi.hoisted(() => ({ queues: new Map<string, unknown>(), available: true }))

function queue(name: string): FakeQueue {
    if (!state.queues.has(name)) state.queues.set(name, new FakeQueue(name))
    return state.queues.get(name) as FakeQueue
}

vi.mock('../queue/queues.js', () => {
    const get = (name: string) => () => (state.available ? queue(name) : null)
    return {
        getPortfolioCheckQueue: get('portfolio-check'),
        getAutoRebalanceCheckQueue: get('auto-rebalance-check'),
        getAnalyticsSnapshotQueue: get('analytics-snapshot'),
        getAnalyticsCompactionQueue: get('analytics-compaction'),
        getIdempotencyCleanupQueue: get('idempotency-cleanup'),
        getPriceHistorySnapshotQueue: get('price-history-snapshot'),
        getPriceHistoryPruneQueue: get('price-history-prune'),
        getScheduledExportQueue: get('scheduled-export'),
        getQueueByName: (name: string) => (state.available ? queue(name) : null),
    }
})
vi.mock('../services/notificationService.js', () => ({ notificationService: { processDigests: vi.fn() } }))
vi.mock('../notifications/digest.js', () => ({ sendDigests: vi.fn() }))
vi.mock('../queue/workers/portfolioCheckWorker.js', () => ({ setPortfolioCheckSchedulerRegistered: vi.fn() }))
vi.mock('../jobs/autoRebalance.js', () => ({ setAutoRebalanceSchedulerRegistered: vi.fn() }))
vi.mock('../queue/workers/analyticsSnapshotWorker.js', () => ({ setAnalyticsSnapshotSchedulerRegistered: vi.fn() }))
vi.mock('../queue/workers/analyticsCompactionWorker.js', () => ({ setAnalyticsCompactionSchedulerRegistered: vi.fn() }))
vi.mock('../queue/workers/idempotencyCleanupWorker.js', () => ({ setIdempotencyCleanupSchedulerRegistered: vi.fn() }))
vi.mock('../queue/workers/userAlertsWorker.js', () => ({ setUserAlertsSchedulerRegistered: vi.fn() }))
vi.mock('../queue/workers/scheduledExportWorker.js', () => ({ setScheduledExportSchedulerRegistered: vi.fn() }))
vi.mock('../utils/logger.js', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    logAudit: vi.fn(),
}))

import { startQueueScheduler, stopQueueScheduler } from '../queue/scheduler.js'

const RECURRING = {
    'portfolio-check': 'repeatable-portfolio-check',
    'auto-rebalance-check': 'repeatable-auto-rebalance',
    'analytics-snapshot': 'repeatable-analytics-snapshot',
    'analytics-compaction': 'repeatable-analytics-compaction',
    'idempotency-cleanup': 'repeatable-idempotency-cleanup',
    'price-history-snapshot': 'repeatable-price-history-snapshot',
    'price-history-prune': 'repeatable-price-history-prune',
    'user-alerts': 'repeatable-user-alerts-check',
    'scheduled-export': 'repeatable-scheduled-export',
}

describe('queue scheduler', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z') })
        state.queues.clear()
        state.available = true
    })
    afterEach(() => { vi.useRealTimers() })

    it('registers one schedule per recurring job, however often it starts', async () => {
        await startQueueScheduler()
        await startQueueScheduler()

        for (const [queueName, schedulerId] of Object.entries(RECURRING)) {
            expect([...queue(queueName).schedulers.keys()], queueName).toEqual([schedulerId])
        }
    })

    it('replays runs that were missed while the service was down', async () => {
        const autoRebalance = queue('auto-rebalance-check')
        await autoRebalance.upsertJobScheduler(RECURRING['auto-rebalance-check'], { pattern: '*/15 * * * *' }, { name: 'x' })
        autoRebalance.schedulers.get(RECURRING['auto-rebalance-check'])!.next = Date.now() - 35 * 60_000

        await startQueueScheduler()

        expect(autoRebalance.added.filter((name) => name === 'recovery-auto-rebalance')).toHaveLength(2)
    })

    it('replays nothing on a first start', async () => {
        await startQueueScheduler()
        for (const queueName of Object.keys(RECURRING)) {
            expect(queue(queueName).added.some((name) => name.startsWith('recovery-')), queueName).toBe(false)
        }
    })

    it('removes every schedule on stop', async () => {
        await startQueueScheduler()
        await stopQueueScheduler()
        for (const queueName of Object.keys(RECURRING)) {
            expect(queue(queueName).schedulers.size, queueName).toBe(0)
        }
    })

    it('does nothing when Redis is unavailable', async () => {
        state.available = false
        await expect(startQueueScheduler()).resolves.toBeUndefined()
        await expect(stopQueueScheduler()).resolves.toBeUndefined()
    })
})
