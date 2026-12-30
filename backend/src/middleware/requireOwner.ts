import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { getAuthConfig } from '../services/authService.js'
import { databaseService } from '../services/databaseService.js'
import { portfolioStorage } from '../services/portfolioStorage.js'
import { fail } from '../utils/apiResponse.js'
import { getErrorMessage, getErrorObject } from '../utils/helpers.js'
import { logger } from '../utils/logger.js'
import { routeParam } from '../utils/routeParams.js'
import { requireJwt } from './requireJwt.js'

type OwnerLookup = (req: Request) => Promise<string | null | undefined> | string | null | undefined

/**
 * Lets a request through only when the signed-in address owns the resource.
 *
 * With auth disabled (no `JWT_SECRET`) there is no identity to compare, so the
 * request passes and the handler behaves as it does in local development.
 *
 * Mount this before `idempotencyMiddleware`: that middleware can replay a stored
 * response, which must never happen for a caller who has not been checked.
 */
function requireOwner(lookup: OwnerLookup, resource: string, forbiddenMessage: string): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!getAuthConfig().enabled) return next()

        requireJwt(req, res, () => {
            Promise.resolve()
                .then(() => lookup(req))
                .then((owner) => {
                    if (!owner) return fail(res, 404, 'NOT_FOUND', `${resource} not found`)
                    if (owner !== req.user?.address) return fail(res, 403, 'FORBIDDEN', forbiddenMessage)
                    next()
                })
                .catch((error: unknown) => {
                    logger.error('[AUTH] Ownership check failed', { error: getErrorObject(error) })
                    fail(res, 500, 'INTERNAL_ERROR', getErrorMessage(error))
                })
        })
    }
}

/** The portfolio named by the `:id` route parameter must belong to the caller. */
export function requirePortfolioOwner(forbiddenMessage: string): RequestHandler {
    return requireOwner(
        async (req) => (await portfolioStorage.getPortfolio(routeParam(req, 'id')))?.userAddress,
        'Portfolio',
        forbiddenMessage,
    )
}

/** The portfolio named by `portfolioId` in the request body must belong to the caller. */
export function requireBodyPortfolioOwner(forbiddenMessage: string): RequestHandler {
    return requireOwner(
        async (req) => (await portfolioStorage.getPortfolio(String(req.body?.portfolioId ?? '')))?.userAddress,
        'Portfolio',
        forbiddenMessage,
    )
}

/** The draft named by the `:id` route parameter must belong to the caller. */
export function requireDraftOwner(forbiddenMessage: string): RequestHandler {
    return requireOwner(
        (req) => databaseService.getDraft(routeParam(req, 'id'))?.userAddress as string | undefined,
        'Draft',
        forbiddenMessage,
    )
}

/**
 * The address a request acts for must be the caller's own. Requests that carry
 * no address are passed on so that the handler can report the missing field.
 */
export function requireSelf(
    readAddress: (req: Request) => unknown,
    forbiddenMessage: string,
): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!getAuthConfig().enabled) return next()

        requireJwt(req, res, () => {
            const address = readAddress(req)
            if (address !== undefined && address !== null && address !== req.user?.address) {
                return fail(res, 403, 'FORBIDDEN', forbiddenMessage)
            }
            next()
        })
    }
}
