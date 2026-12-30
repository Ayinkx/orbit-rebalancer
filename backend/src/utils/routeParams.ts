import type { Request } from 'express'

/**
 * Reads a named route parameter as a single string.
 *
 * Express 5 types `req.params` values as `string | string[]` because a wildcard
 * segment (`/files/*path`) is parsed into an array. Ordinary `:id` segments are
 * always strings, so route handlers use this helper instead of casting.
 * Returns an empty string when the parameter is missing.
 */
export function routeParam(req: Pick<Request, 'params'>, name: string): string {
    const value = (req.params as Record<string, string | string[] | undefined> | undefined)?.[name]
    if (Array.isArray(value)) return value.join('/')
    return value ?? ''
}
