# Orbit Rebalancer

<p align="center">
  <img src="https://img.shields.io/badge/Stellar-Reflector%20Protocol-blue" alt="Stellar" />
  <img src="https://img.shields.io/badge/Soroban-Smart%20Contracts-orange" alt="Soroban" />
  <img src="https://img.shields.io/badge/Backend-Node.js%20%2F%20Express%20%2F%20TypeScript-green" alt="Backend" />
  <img src="https://img.shields.io/badge/license-MIT-brightgreen" alt="License" />
</p>

[![GitHub Repo](https://img.shields.io/badge/repo-Orbit%20Rebalancer-blue?style=flat-square)](https://github.com/Ayinkx/orbit-rebalancer)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**Docs:** [English](README.md) · [Español](docs/README.es.md) · [Português](docs/README.pt.md)

**UI languages:** English · Español · Português · Français · Deutsch

---

## Overview

Orbit Rebalancer is an **intelligent DeFi portfolio management platform** built on Stellar that automatically rebalances crypto portfolios using real-time price data from Reflector oracles.  

It helps users maintain optimal asset allocation through automated rebalancing triggered by configurable drift thresholds while leveraging Stellar's fast, low-cost infrastructure.

---

## Features

* **Smart Rebalancing** – Automatic maintenance of target allocations based on threshold triggers.
* **Target-Weight Invariants & Bounds** – Portfolio allocations are strictly bounded (1..=10,000 bps per asset) and verified to sum to exactly 100% (10,000 bps) in integer units; under-allocation, over-allocation, or unauthorized submissions are rejected atomically, preserving stored weights, current balances, and contract funds unchanged while emitting events only for committed state transitions to allow unambiguous off-chain state reconstruction.
* **Bounded Drift Thresholds** – Portfolio thresholds are constrained to 1%–50%; an out-of-range threshold is rejected atomically, so no portfolio, balance or configuration is changed.
* **Admin-Gated Price Source** – Only the contract admin can change the oracle price source or its deviation bound; a rejected caller leaves the authorized oracle, balances and last accepted price unchanged.
* **Bounded Quote Freshness** – Oracle quotes are accepted up to 1 hour old; an older quote is stale, its asset is skipped, and the rebalance is blocked with `StaleOraclePrice`.
* **Multi-Wallet Support** – Compatible with Freighter, Rabet, xBull, and other Stellar wallets.
* **Real-Time Price Feeds** – Powered by Reflector oracles with API fallbacks.
* **Risk Management** – Circuit breakers, concentration limits, and volatility detection.
* **Professional UI** – Responsive interface with real-time portfolio visualization.
* **Portfolio Drift Chart UX Contract** – Signed zero/negative drift, the chart scale, and an as-of timestamp stay visible across time ranges.
  A late price update after a range change must expose retry or correction without duplicate actions or losing unrelated edits.
  Keyboard and screen-reader users must get named controls, retained focus, and state announcements.
  Controls and chart details must remain operable at 320px and 200% text size without horizontal clipping.
* **Demo Mode** – $10,000 simulated portfolio for testing.
* **Trust & Transparency** – Landing page summarizes architecture, risk controls, and observability; legal documents show a fixed version and effective date.

---

## Project Roadmap

See where the Orbit Rebalancer is headed!

| **Next** | **Later** |
| :--- | :--- |
| Multi-hop swaps in the contract | Mobile app |
| Limit orders in the contract | Team portfolios with roles |
| Sign-in for multi-signature accounts | Lending integration |

**[View detailed roadmap →](docs/ROADMAP.md)**

---

## Architecture

```text
orbit-rebalancer/
├── contracts/     # Soroban smart contracts
├── frontend/      # React + TypeScript frontend
├── backend/       # Node.js + Express API
├── deployment/    # Docker deployment files
├── scripts/       # Test, validation, and observability tooling
├── security/      # SBOM and npm audit baseline
├── terraform/     # AWS infrastructure (RDS, SNS, budgets)
└── docs/          # Documentation (including ADRs)
```

### Core terms

New contributors should read the [glossary](docs/GLOSSARY.md) before deeper setup or contract work.

| Term | Meaning |
| :--- | :--- |
| Portfolio | The user-managed allocation object, tracked by `portfolio_id` |
| Target allocation, rebalance threshold, slippage tolerance | The main contract parameters for automated rebalancing |
| Reflector oracle | The price source the contract uses for drift and rebalance decisions |
| Cooldown period, emergency stop | Built-in safety controls for rebalances |

### Tech stack

| Layer | Technology |
| :--- | :--- |
| Smart contracts | Rust + Soroban |
| Frontend | React + TypeScript + Tailwind CSS |
| Backend | Node.js + Express + TypeScript |
| Price data | Reflector, with CoinGecko as fallback. See [backend oracle quotes](backend/docs/oracle-quotes.md) for precision and fallback diagnostics |

---

## Getting started

### Prerequisites

* Node.js (the version in [`.nvmrc`](.nvmrc)) and npm 10 or later
* Rust and Cargo. [`rust-toolchain.toml`](rust-toolchain.toml) selects the right version for you
* [Stellar CLI](https://developers.stellar.org/docs/tools/cli), 25.2 or newer, only for building and deploying the contract
* A Stellar wallet, such as Freighter or Rabet

### Installation

```bash
git clone https://github.com/Ayinkx/orbit-rebalancer.git
cd orbit-rebalancer

# Frontend
cd frontend && npm install && cd ..

# Backend
cd backend && npm install && cd ..

# Smart contracts
cd contracts && cargo build && cd ..
```

### Environment setup

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Edit both `.env` files with your own configuration (contract addresses, API keys, and so on).

* **Environment reference:** every backend variable is described in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).
* **API versioning:** the frontend calls `/api/v1/*` for resource routes by default (`VITE_API_VERSION=v1` in `frontend/.env.example`). Sign-in routes stay at `/api/auth/*`. See [docs/API.md](docs/API.md).
* **API client example:** [scripts/python_api_client.py](scripts/python_api_client.py).

### Database setup

Local development uses SQLite: leave the PostgreSQL variables unset, and the backend creates `backend/data/portfolio.db` (or the file named by `DB_PATH`) when it starts. The database starts empty unless `ENABLE_DEMO_DB_SEED` or demo mode is on.

With `DATABASE_URL`, or `PGHOST` / `PGDATABASE` / `PGUSER`, the backend uses PostgreSQL. Apply the migrations first:

```bash
cd backend
npm run db:migrate            # apply migrations
npm run db:migrate:dry-run    # preview migrations
```

### Email notifications (optional)

Any SMTP provider works. This is a Gmail example for `backend/.env`:

```bash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
SMTP_FROM=your-email@gmail.com
```

Send yourself a test notification while the backend is running:

```bash
curl -X POST http://localhost:3001/api/v1/notifications/test \
  -H "Content-Type: application/json" \
  -d '{"userId": "YOUR_STELLAR_ADDRESS", "eventType": "rebalance"}'
```

### Run it locally

```bash
# Terminal 1: backend, http://localhost:3001
cd backend && npm run dev

# Terminal 2: frontend, http://localhost:3000
cd frontend && npm run dev
```

### Docker

```bash
docker compose -f deployment/docker-compose.yml config
docker compose -f deployment/docker-compose.yml up --build -d
```

---

## Usage

New to the platform? The [visual demo walkthrough](docs/DEMO_WALKTHROUGH.md) shows each step with screenshots.

1. Connect your Stellar wallet and approve the sign-in request. It is free and cannot move funds.
2. Create a portfolio and set target allocations. They must add up to 100%, with at most 10 assets.
3. Choose a rebalance threshold between 1% and 50%.
4. Preview a rebalance with a dry run, then execute it.

Before a trade runs, these safety checks can stop it:

* **Volatility detection** pauses rebalancing during extreme market conditions.
* **Concentration limits** prevent over-allocation to a single asset.
* **Circuit breakers** run several checks before executing trades.

Email and webhook notifications are configurable per user for rebalances, circuit breakers, price movements and risk changes.

---

## API reference

Use `/api/v1/*`. The unversioned `/api/*` routes are deprecated.

| Action | Request |
| :--- | :--- |
| Create a portfolio | `POST /api/v1/portfolio` |
| Get a portfolio | `GET /api/v1/portfolio/:id` |
| Preview the rebalance plan | `GET /api/v1/portfolio/:id/rebalance-plan` |
| Dry-run a rebalance (no database writes, no contract call) | `POST /api/v1/portfolio/:id/rebalance/dry-run` |
| Execute a rebalance | `POST /api/v1/portfolio/:id/rebalance` |
| Get the rebalance status | `GET /api/v1/portfolio/:id/rebalance-status` |
| Subscribe to notifications | `POST /api/v1/notifications/subscribe` |
| Get notification preferences | `GET /api/v1/notifications/preferences?userId=STELLAR_ADDRESS` |
| Unsubscribe from notifications | `DELETE /api/v1/notifications/unsubscribe?userId=STELLAR_ADDRESS` |
| Get prices | `GET /api/v1/prices` |

```bash
curl -X POST http://localhost:3001/api/v1/portfolio \
  -H "Content-Type: application/json" \
  -d '{"userAddress": "STELLAR_ADDRESS", "allocations": {"XLM": 40, "USDC": 35, "BTC": 25}, "threshold": 5}'
```

When `JWT_SECRET` is set, requests that change a portfolio must be signed in as its owner. The full reference is in [docs/API.md](docs/API.md).

---

## Smart contract deployment

```bash
cd contracts

# Build the contract
stellar contract build

# Deploy it to testnet
stellar contract deploy \
  --wasm target/wasm32v1-none/release/portfolio_rebalancer.wasm \
  --source deployer \
  --network testnet

# Initialize it
stellar contract invoke \
  --id YOUR_CONTRACT_ID \
  --source deployer \
  --network testnet \
  -- initialize \
  --admin YOUR_ADMIN_ADDRESS \
  --reflector_address YOUR_REFLECTOR_ORACLE_ADDRESS
```

`make hash` prints the SHA-256 hash of the built WASM, so that a deployment can be checked against the source.

* Contract interface (functions, errors, types): [contracts/CONTRACT_ABI.md](contracts/CONTRACT_ABI.md)
* Common invoke commands: [docs/soroban-cookbook.md](docs/soroban-cookbook.md)
* Frontend compatibility: [docs/CONTRACT_CAPABILITY_MATRIX.md](docs/CONTRACT_CAPABILITY_MATRIX.md)
* Deployment checklist: [docs/CONTRACT_DEPLOYMENT_CHECKLIST.md](docs/CONTRACT_DEPLOYMENT_CHECKLIST.md)

---

## Testing

```bash
# Everything: contracts, backend and frontend
npm test

# One part at a time
cd contracts && cargo test --features integration
cd backend && npm test
cd frontend && npm run test:unit

# Contract gas benchmarks
cd contracts && make bench
```

The [CI workflow](.github/workflows/ci.yml) runs the same builds, checks and tests on every pull request. [docs/TESTING.md](docs/TESTING.md) shows how to run a single file and how to read a failure.

---

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) is the canonical guide: local setup, optional services (Redis, PostgreSQL, SMTP), test commands and API doc generation.

1. Pick an [open issue](https://github.com/Ayinkx/orbit-rebalancer/issues) and comment on it.
2. Fork the repository and create a branch: `git checkout -b feature/awesome-feature`.
3. Make sure the checks above pass.
4. Open a pull request that links to the issue, or explains why there is none. A check enforces this.

Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Troubleshooting

* **Wallet problems** (not installed, timeouts, signing failures, network mismatch): [Wallet Troubleshooting FAQ](docs/WALLET_TROUBLESHOOTING.md)
* **What happens to a portfolio when the wallet stays disconnected:** [Disconnected Wallet Behavior](docs/DISCONNECTED_WALLET_BEHAVIOR.md)
* **Backend, database and environment problems:** the "Common setup failures" section of [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)

## License

This project is licensed under the [MIT License](LICENSE).

## Acknowledgments

* Stellar Development Foundation
* Reflector Protocol
* Soroban
* Community wallet integrations
