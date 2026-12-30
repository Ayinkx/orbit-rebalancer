const LOCAL_BACKEND_URL = 'http://localhost:3001'

/**
 * Returns the backend address used for API calls, sign-in and WebSockets.
 *
 * `VITE_API_URL` wins when it is set. Otherwise a page opened on this machine
 * or the local network talks to the local backend, and a deployed page talks to
 * the address that served it. There is no built-in remote server: a deployment
 * without `VITE_API_URL` must never send its users' data to another project.
 */
export function getApiBaseUrl(): string {
    const configured = import.meta.env?.VITE_API_URL
    if (configured) return configured

    if (typeof window === 'undefined') return LOCAL_BACKEND_URL

    const { hostname, origin } = window.location
    const isLocal =
        hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('192.168.')
    return isLocal ? LOCAL_BACKEND_URL : origin
}
