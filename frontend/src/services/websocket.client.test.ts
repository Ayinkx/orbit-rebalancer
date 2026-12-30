import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RebalancerWSClient } from './websocket.client'

class FakeWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static all: FakeWebSocket[] = []
    readyState = FakeWebSocket.CONNECTING
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: (event: { code: number; reason: string }) => void
    close = vi.fn()
    send = vi.fn()
    constructor(readonly url: string) {
        FakeWebSocket.all.push(this)
    }
    /** What the browser does when the server closes the connection. */
    closedByServer(code: number, reason = '') {
        this.readyState = FakeWebSocket.OPEN
        this.onopen?.()
        this.onclose?.({ code, reason })
    }
}

beforeEach(() => {
    vi.useFakeTimers()
    FakeWebSocket.all = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe('RebalancerWSClient', () => {
    it.each(['Authentication failed: Token is required', 'Token expired at 2026-01-01T00:00:00.000Z'])(
        'waits for a sign-in after "%s"', (reason) => {
            const states: string[] = []
            const onSignInRequired = vi.fn()
            new RebalancerWSClient('ws://test', { onStateChange: (s) => states.push(s), onSignInRequired }).connect()

            FakeWebSocket.all[0].closedByServer(1008, reason)
            vi.advanceTimersByTime(120_000)

            expect(FakeWebSocket.all).toHaveLength(1)
            expect(onSignInRequired).toHaveBeenCalledOnce()
            expect(states.at(-1)).toBe('paused')
        })

    it.each([[1006, ''], [1008, 'Rate limit exceeded']])('tries again after close code %i "%s"', (code, reason) => {
        const onSignInRequired = vi.fn()
        new RebalancerWSClient('ws://test', { onSignInRequired }).connect()
        FakeWebSocket.all[0].closedByServer(code, reason)
        vi.advanceTimersByTime(2_000)
        expect(FakeWebSocket.all).toHaveLength(2)
        expect(onSignInRequired).not.toHaveBeenCalled()
    })

    it('asks for updates and is connected once the server confirms', () => {
        const states: string[] = []
        new RebalancerWSClient('ws://test', { onStateChange: (s) => states.push(s) }).connect()
        const [socket] = FakeWebSocket.all
        socket.readyState = FakeWebSocket.OPEN
        socket.onopen?.()
        expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ type: 'SUBSCRIBE', version: '1.0.0' })
        expect(states.at(-1)).toBe('connecting')
        socket.onmessage?.({ data: JSON.stringify({ type: 'SUBSCRIBED' }) })
        expect(states.at(-1)).toBe('connected')
    })

    it('restarts on one new connection, with the address of that moment', () => {
        let session = 'first'
        const client = new RebalancerWSClient(() => `ws://test?token=${session}`)
        client.connect()
        session = 'second'
        client.restart()

        const [first, second] = FakeWebSocket.all
        expect(first.close).toHaveBeenCalledOnce()
        expect(second.url).toBe('ws://test?token=second')

        first.onclose?.({ code: 1005, reason: '' })
        vi.advanceTimersByTime(120_000)
        expect(FakeWebSocket.all).toHaveLength(2)
    })
})
