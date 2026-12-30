import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type Express, type RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'

const mocks = vi.hoisted(() => ({ getPortfolio: vi.fn(), getDraft: vi.fn() }))

vi.mock('../services/portfolioStorage.js', () => ({
    portfolioStorage: { getPortfolio: mocks.getPortfolio },
}))
vi.mock('../services/databaseService.js', () => ({
    databaseService: { getDraft: mocks.getDraft },
}))
vi.mock('../utils/logger.js', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    logAudit: vi.fn(),
}))

import {
    requireBodyPortfolioOwner,
    requireDraftOwner,
    requirePortfolioOwner,
    requireSelf,
} from '../middleware/requireOwner.js'

const SECRET = 'require-owner-test-secret-at-least-32-chars'
const OWNER = 'GOWNER'
const STRANGER = 'GSTRANGER'
const MESSAGE = 'Not yours'

function tokenFor(address: string): string {
    return `Bearer ${jwt.sign({ sub: address, type: 'access' }, SECRET, { expiresIn: '5m' })}`
}

function appWith(guard: RequestHandler): Express {
    const app = express()
    app.use(express.json())
    app.post('/things/:id', guard, (_req, res) => { res.status(200).json({ reached: true }) })
    return app
}

describe('ownership guards', () => {
    beforeEach(() => {
        vi.stubEnv('JWT_SECRET', SECRET)
        mocks.getPortfolio.mockReset().mockImplementation(async (id: string) =>
            id === 'p1' ? { id, userAddress: OWNER } : undefined)
        mocks.getDraft.mockReset().mockImplementation((id: string) =>
            id === 'd1' ? { id, userAddress: OWNER } : undefined)
    })
    afterEach(() => { vi.unstubAllEnvs() })

    describe.each([
        { name: 'requirePortfolioOwner', guard: () => requirePortfolioOwner(MESSAGE), known: '/things/p1', unknown: '/things/nope', body: {} },
        { name: 'requireDraftOwner', guard: () => requireDraftOwner(MESSAGE), known: '/things/d1', unknown: '/things/nope', body: {} },
    ])('$name', ({ guard, known, unknown }) => {
        it('lets the owner through', async () => {
            await request(appWith(guard())).post(known).set('Authorization', tokenFor(OWNER)).expect(200, { reached: true })
        })

        it('refuses a caller who is not signed in', async () => {
            const res = await request(appWith(guard())).post(known).expect(401)
            expect(res.body.error.code).toBe('UNAUTHORIZED')
        })

        it('refuses another signed-in address', async () => {
            const res = await request(appWith(guard())).post(known).set('Authorization', tokenFor(STRANGER)).expect(403)
            expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: MESSAGE })
        })

        it('reports a missing resource', async () => {
            await request(appWith(guard())).post(unknown).set('Authorization', tokenFor(OWNER)).expect(404)
        })

        it('does not apply while auth is disabled', async () => {
            vi.stubEnv('JWT_SECRET', '')
            await request(appWith(guard())).post(known).expect(200)
        })
    })

    it('refuses the request when the lookup fails', async () => {
        mocks.getPortfolio.mockRejectedValueOnce(new Error('database is locked'))
        await request(appWith(requirePortfolioOwner(MESSAGE)))
            .post('/things/p1').set('Authorization', tokenFor(OWNER)).expect(500)
    })

    it('checks the portfolio named in the body', async () => {
        const app = appWith(requireBodyPortfolioOwner(MESSAGE))
        await request(app).post('/things/x').set('Authorization', tokenFor(OWNER)).send({ portfolioId: 'p1' }).expect(200)
        await request(app).post('/things/x').set('Authorization', tokenFor(STRANGER)).send({ portfolioId: 'p1' }).expect(403)
        await request(app).post('/things/x').set('Authorization', tokenFor(OWNER)).send({}).expect(404)
    })

    describe('requireSelf', () => {
        const app = () => appWith(requireSelf((req) => req.body?.userAddress, MESSAGE))

        it('accepts the caller\'s own address and refuses any other', async () => {
            await request(app()).post('/things/x').set('Authorization', tokenFor(OWNER)).send({ userAddress: OWNER }).expect(200)
            await request(app()).post('/things/x').set('Authorization', tokenFor(STRANGER)).send({ userAddress: OWNER }).expect(403)
        })

        it('needs a signed-in caller', async () => {
            await request(app()).post('/things/x').send({ userAddress: OWNER }).expect(401)
        })

        it('leaves a missing address for the handler to report', async () => {
            await request(app()).post('/things/x').set('Authorization', tokenFor(OWNER)).send({}).expect(200)
        })
    })
})
