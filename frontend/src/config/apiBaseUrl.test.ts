import { afterEach, describe, expect, it, vi } from 'vitest'
import { getApiBaseUrl } from './apiBaseUrl'

const openPageAt = (url: string) => {
    const { hostname, origin } = new URL(url)
    vi.stubGlobal('window', { location: { hostname, origin } })
}

describe('getApiBaseUrl', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
    })

    it('uses VITE_API_URL when it is set', () => {
        vi.stubEnv('VITE_API_URL', 'https://api.example.com')
        openPageAt('https://app.example.com')
        expect(getApiBaseUrl()).toBe('https://api.example.com')
    })

    it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://192.168.1.20:3000'])(
        'uses the local backend for a page opened at %s',
        (url) => {
            vi.stubEnv('VITE_API_URL', '')
            openPageAt(url)
            expect(getApiBaseUrl()).toBe('http://localhost:3001')
        },
    )

    it('uses the address that served the page when a deployment sets nothing', () => {
        vi.stubEnv('VITE_API_URL', '')
        openPageAt('https://app.example.com')
        expect(getApiBaseUrl()).toBe('https://app.example.com')
    })

    it('uses the local backend outside a browser', () => {
        vi.stubEnv('VITE_API_URL', '')
        vi.stubGlobal('window', undefined)
        expect(getApiBaseUrl()).toBe('http://localhost:3001')
    })
})
