import { renderHook, act } from '@testing-library/react'
import {
    RealtimeConnectionProvider,
    useRealtimeConnection,
} from './RealtimeConnectionContext'
import { announceAuthSessionRestored, clearTokens, setTokens } from '../services/authService'
import { RebalancerWSClient } from '../services/websocket.client'
import React from 'react'
import { vi, describe, it, expect, beforeEach, afterEach, Mock } from 'vitest'

vi.mock('../services/websocket.client')

const refresh = vi.hoisted(() => vi.fn(async () => false))
vi.mock('../services/authService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../services/authService')>()),
    refresh,
}))

describe('RealtimeConnectionContext', () => {
    let mockClient: any
    let mockSetState: any
    let mockOnMessage: any

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()

        ;(RebalancerWSClient as Mock).mockImplementation(function(this: any, _url: any, options: any) {
            mockSetState = options.onStateChange
            mockOnMessage = options.onMessage
            mockClient = {
                connect: vi.fn(),
                disconnect: vi.fn(),
                send: vi.fn(),
                setPaused: vi.fn(),
                resume: vi.fn(),
                restart: vi.fn(),
            }
            return mockClient
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <RealtimeConnectionProvider>{children}</RealtimeConnectionProvider>
    )

    it('connects with the current session and restarts when it changes', () => {
        clearTokens()
        const { unmount } = renderHook(() => useRealtimeConnection(), { wrapper })
        const getUrl = (RebalancerWSClient as Mock).mock.calls[0][0] as () => string
        expect(new URL(getUrl()).searchParams.has('token')).toBe(false)

        setTokens({ accessToken: 'session', refreshToken: 'r', expiresIn: 900, refreshExpiresIn: 900 })
        expect(new URL(getUrl()).searchParams.get('token')).toBe('session')

        announceAuthSessionRestored()
        expect(mockClient.restart).toHaveBeenCalledOnce()
        unmount()
        announceAuthSessionRestored()
        expect(mockClient.restart).toHaveBeenCalledOnce()
        clearTokens()
    })

    it('renews an expired session once until it is connected again', () => {
        renderHook(() => useRealtimeConnection(), { wrapper })
        const options = (RebalancerWSClient as Mock).mock.calls[0][1]
        options.onSignInRequired()
        options.onSignInRequired()
        expect(refresh).toHaveBeenCalledOnce()

        act(() => mockSetState('connected'))
        options.onSignInRequired()
        expect(refresh).toHaveBeenCalledTimes(2)
    })

    it('classifies quality correctly based on latency and disconnects', () => {
        const { result } = renderHook(() => useRealtimeConnection(), { wrapper })

        // Initial state
        expect(result.current.quality).toBe('unknown')

        // Connect
        act(() => {
            mockSetState('connected')
        })
        expect(result.current.quality).toBe('good')

        // Simulate good latency
        act(() => {
            mockOnMessage({ type: 'PONG', timestamp: Date.now() - 50 })
        })
        expect(result.current.quality).toBe('good')

        // Simulate degraded latency
        act(() => {
            mockOnMessage({ type: 'PONG', timestamp: Date.now() - 250 })
        })
        expect(result.current.quality).toBe('degraded')

        // Simulate poor latency
        act(() => {
            mockOnMessage({ type: 'PONG', timestamp: Date.now() - 550 })
        })
        expect(result.current.quality).toBe('poor')

        // Simulate back to good latency
        act(() => {
            mockOnMessage({ type: 'PONG', timestamp: Date.now() - 50 })
        })
        expect(result.current.quality).toBe('good')

        // Simulate multiple disconnects to trigger poor quality
        act(() => {
            mockSetState('disconnected')
        })
        expect(result.current.quality).toBe('unknown')

        act(() => {
            mockSetState('connected')
        })

        act(() => {
            mockSetState('disconnected')
        })
        expect(result.current.quality).toBe('unknown')

        act(() => {
            mockSetState('connected')
        })
        expect(result.current.quality).toBe('poor') // Due to 2 recent disconnects
    })
})
