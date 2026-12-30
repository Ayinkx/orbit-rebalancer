import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NetworkMismatchBanner } from './NetworkMismatchBanner'

afterEach(cleanup)

const mockSwitchAdapter = vi.hoisted(() => ({
  name: 'Hana',
  type: 'hana',
  isAvailable: vi.fn(() => true),
  connect: vi.fn(),
  isConnected: vi.fn(),
  disconnect: vi.fn(),
  signTransaction: vi.fn(),
  switchNetwork: vi.fn().mockResolvedValue(undefined),
}))

// The adapter is only looked up when the banner knows the wallet type.
vi.mock('../utils/walletAdapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/walletAdapters')>()),
  getAdapter: () => mockSwitchAdapter,
}))

vi.mock('../utils/networkDetection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/networkDetection')>()),
  detectWalletNetwork: async () => 'testnet',
}))

describe('NetworkMismatchBanner', () => {
  it('renders mismatch warning with network labels', () => {
    render(
      <NetworkMismatchBanner
        configuredNetwork="mainnet"
        walletNetwork="testnet"
      />
    )

    expect(screen.getAllByText('Wallet network mismatch')[0]).toBeInTheDocument()
    expect(screen.getAllByText(/Testnet/)[0]).toBeInTheDocument()
    expect(screen.getAllByText(/Mainnet \(Public\)/)[0]).toBeInTheDocument()
  })

  it('renders with unknown wallet network', () => {
    render(
      <NetworkMismatchBanner
        configuredNetwork="testnet"
        walletNetwork={null}
      />
    )

    expect(screen.getAllByText('Wallet network mismatch')[0]).toBeInTheDocument()
  })

  it('calls onDismiss when dismiss button clicked', async () => {
    const onDismiss = vi.fn()
    render(
      <NetworkMismatchBanner
        configuredNetwork="testnet"
        walletNetwork="mainnet"
        onDismiss={onDismiss}
      />
    )

    const [dismissButton] = screen.getAllByLabelText('Dismiss network mismatch warning')
    await userEvent.click(dismissButton)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('includes link to troubleshooting guide', () => {
    render(
      <NetworkMismatchBanner
        configuredNetwork="testnet"
        walletNetwork="mainnet"
      />
    )

    const [link] = screen.getAllByText('Wallet troubleshooting guide')
    expect(link).toBeInTheDocument()
    expect(link).toHaveAttribute(
      'href',
      'https://github.com/Ayinkx/orbit-rebalancer/blob/main/docs/WALLET_TROUBLESHOOTING.md',
    )
  })

  it('shows manual instructions for wallets without programmatic switch support', () => {
    render(
      <NetworkMismatchBanner
        configuredNetwork="mainnet"
        walletNetwork="testnet"
      />
    )

    const instructions = screen.getAllByText(/Switch your wallet to Mainnet/i)
    expect(instructions.length).toBeGreaterThanOrEqual(1)
  })

  it('shows switch network button for wallets that support programmatic switch', async () => {
    render(
      <NetworkMismatchBanner
        configuredNetwork="testnet"
        walletNetwork="mainnet"
        walletType="hana"
      />
    )

    expect(screen.getByText(/Switch to testnet/i)).toBeInTheDocument()
  })

  it('dismisses banner after a successful simulated network switch', async () => {
    const onDismiss = vi.fn()

    render(
      <NetworkMismatchBanner
        configuredNetwork="testnet"
        walletNetwork="mainnet"
        walletType="hana"
        onDismiss={onDismiss}
      />
    )

    const switchButton = screen.getByText(/Switch to testnet/i)
    await userEvent.click(switchButton)

    await vi.waitFor(() => {
      expect(screen.queryByText('Wallet network mismatch')).not.toBeInTheDocument()
    })
  })
})
