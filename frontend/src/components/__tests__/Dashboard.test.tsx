import React from 'react'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Mock the hooks used by Dashboard to control returned data
vi.mock('../../hooks/queries/usePortfolioQuery', async importOriginal => ({
  ...await importOriginal<typeof import('../../hooks/queries/usePortfolioQuery')>(),
  usePortfolioCostSummary: () => ({ data: null, isLoading: false }),
  useUserPortfolios: (_publicKey: string | null) => ({ data: [], isLoading: false, isError: false, error: null }),
  usePortfolioDetails: () => ({ data: null, isLoading: false, isError: false, error: null }),
  useRebalanceEstimate: () => ({ data: null }),
  portfolioKeys: { all: ['portfolios'] }
}))

vi.mock('../../hooks/queries/usePricesQuery', () => ({
  usePrices: () => ({ data: null, isLoading: false, isError: false }),
  priceKeys: { all: ['prices'] },
  formatPriceFeedSummary: () => 'No price data'
}))

vi.mock('../../hooks/mutations/usePortfolioMutations', () => ({
  useExecuteRebalanceMutation: () => ({ mutateAsync: async () => ({}) })
}))

// PriceTracker needs the realtime provider; it is not under test here.
vi.mock('../PriceTracker', () => ({ default: () => <div>Price Tracker</div> }))

import Dashboard from '../Dashboard'

const renderDashboard = (publicKey: string | null, onNavigate: (view: string) => void = () => {}) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Dashboard onNavigate={onNavigate} publicKey={publicKey} />
    </QueryClientProvider>
  )
}

describe('Dashboard empty state', () => {
  afterEach(cleanup)

  it('shows no-portfolios empty state for connected user with no portfolios', () => {
    renderDashboard('GABC1234')
    expect(screen.getByText(/No portfolios yet/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Create Portfolio/i })).toBeTruthy()
  })

  it('sends the user to portfolio setup from the empty state', () => {
    const onNavigate = vi.fn()
    renderDashboard('GABC1234', onNavigate)
    const emptyState = screen.getByRole('region', { name: /No portfolios yet/i })
    fireEvent.click(within(emptyState).getByRole('button', { name: /Create Portfolio/i }))
    expect(onNavigate).toHaveBeenCalledWith('setup')
  })

  it('keeps the demo dashboard when no wallet is connected', () => {
    renderDashboard(null)
    expect(screen.queryByText(/No portfolios yet/i)).toBeNull()
  })
})
