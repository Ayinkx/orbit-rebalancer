import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { SignInError } from './services/authService'
import { WalletError } from './utils/walletAdapters'

const doubles = vi.hoisted(() => ({
    login: vi.fn(),
    clearTokens: vi.fn(),
    reconnect: vi.fn(),
    accepted: false,
}))

vi.mock('./services/authService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./services/authService')>()),
    login: doubles.login,
    clearTokens: doubles.clearTokens,
}))
vi.mock('./utils/walletManager', () => ({
    walletManager: {
        reconnect: doubles.reconnect,
        getPublicKey: () => 'GWALLET',
        getWalletType: () => null,
        getAutoReconnect: () => true,
        getAvailableWallets: () => [],
    },
}))
vi.mock('./config/api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./config/api')>()),
    api: { get: vi.fn(async () => ({ accepted: doubles.accepted })) },
}))
vi.mock('./hooks/useReadinessReport', () => ({
    useReadinessReport: () => ({ notices: [], loadError: null, loading: false, bootReady: true }),
}))
vi.mock('./config/apiCompatibility', () => ({ checkApiCompatibility: async () => null }))
vi.mock('./components/Landing', () => ({
    default: (props: { onNeedsConsent: (pk: string) => void }) => (
        <button onClick={() => props.onNeedsConsent('GWALLET')}>pick wallet</button>
    ),
}))
vi.mock('./components/ConsentGate', () => ({
    default: (props: { onAccept: () => void }) => <button onClick={props.onAccept}>accept terms</button>,
}))
vi.mock('./components/Dashboard', () => ({ default: () => <p>dashboard</p> }))
vi.mock('./components/RealtimeStatusBanner', () => ({ default: () => null }))
vi.mock('./components/BackendCapabilitiesBanner', () => ({ default: () => null }))
vi.mock('./components/DeveloperDrawer', () => ({ default: () => null }))
vi.mock('./components/Onboarding', () => ({ default: () => null, Onboarding: () => null }))
vi.mock('./components/OnboardingChecklist', () => ({ default: () => null, OnboardingChecklist: () => null }))

const renderApp = () => render(<QueryClientProvider client={new QueryClient()}><App /></QueryClientProvider>)

async function acceptTerms() {
    renderApp()
    fireEvent.click(await screen.findByText('pick wallet'))
    fireEvent.click(await screen.findByText('accept terms'))
}

beforeEach(() => {
    doubles.login.mockReset().mockResolvedValue(undefined)
    doubles.reconnect.mockReset().mockResolvedValue(null)
    doubles.accepted = false
})
afterEach(cleanup)

describe('signing in from the app', () => {
    it('signs a new user in after they accept the terms, and says to look at the wallet', async () => {
        let approve = () => undefined as void
        doubles.login.mockImplementation((_pk: string, onWalletPrompt: () => void) => {
            onWalletPrompt()
            return new Promise<void>((resolve) => { approve = resolve })
        })
        await acceptTerms()

        expect(await screen.findByText(/approve the sign-in request in your wallet/i)).toBeTruthy()
        expect(screen.queryByText('dashboard')).toBeNull()

        approve()
        expect(await screen.findByText('dashboard')).toBeTruthy()
        expect(doubles.login).toHaveBeenCalledWith('GWALLET', expect.any(Function))
        expect(screen.queryByText(/approve the sign-in request/i)).toBeNull()
    })

    it('stays off the dashboard and explains when the user declines', async () => {
        doubles.login.mockRejectedValue(new WalletError('declined', 'USER_DECLINED'))
        await acceptTerms()
        expect(await screen.findByText(/you declined the sign-in request/i)).toBeTruthy()
        expect(screen.queryByText('dashboard')).toBeNull()
        expect(screen.getByText('pick wallet')).toBeTruthy()
    })

    it('still opens the dashboard when the server has sign-in switched off', async () => {
        doubles.login.mockRejectedValue(new SignInError('JWT auth not configured (set JWT_SECRET)', 'SERVICE_UNAVAILABLE'))
        await acceptTerms()
        expect(await screen.findByText('dashboard')).toBeTruthy()
    })

    it('signs a returning user in when the page loads', async () => {
        doubles.accepted = true
        doubles.reconnect.mockResolvedValue('GWALLET')
        renderApp()
        expect(await screen.findByText('dashboard')).toBeTruthy()
        await waitFor(() => expect(doubles.login).toHaveBeenCalledWith('GWALLET', expect.any(Function)))
    })
})
