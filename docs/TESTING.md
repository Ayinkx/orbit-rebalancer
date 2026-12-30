# Testing

How to check a change before opening a pull request. The [CI workflow](../.github/workflows/ci.yml) runs the same commands on every pull request.

## Quick reference

| Part | Install once | Check |
| --- | --- | --- |
| Backend | `cd backend && npm ci --ignore-scripts` | `npm run build` and `npm test` |
| Frontend | `cd frontend && npm ci` | `npm run lint`, `npm run build` and `npm run test:unit` |
| Contracts | Rust, from `rust-toolchain.toml` | `cd contracts && cargo test --features integration` |
| Repository scripts | nothing | `node --test scripts/*.test.mjs` |

`npm test` in the repository root runs the contract, backend and frontend suites one after another.

## Backend

```bash
cd backend
npm test                                    # everything
npx vitest run src/test/clone.test.ts       # one file
npx vitest run --shard=1/4                  # one of the four parts CI runs
npm run openapi:export                      # after changing src/openapi/spec.ts
```

- Every test file gets its own temporary SQLite database, so the tests never touch `backend/data/`.
- `queue/rebalanceQueue.integration.test.ts` needs Redis and starts its own server. To use an installed one, set `REDISMS_SYSTEM_BINARY=/usr/bin/redis-server`.
- A route that changes a portfolio needs a signed-in owner when `JWT_SECRET` is set. See `requireOwner.test.ts` for examples.

## Frontend

```bash
cd frontend
npm run test:unit                                       # everything except Storybook
npx vitest run src/components/PortfolioSetup.test.tsx   # one file
npx vitest run -u src/components/RebalanceHistory.test.tsx   # accept a reviewed snapshot change
```

The `storybook` project needs a browser (`npx playwright install chromium`) and does not run in CI yet.

## Contracts

```bash
cd contracts
cargo test --features integration
stellar contract build
```

Building needs the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 25.2 or newer; the Soroban SDK refuses a plain `cargo build` for WASM.

The `integration` feature includes the tests that call a mock price oracle. Without it they are skipped.

## Reading a failure in CI

Each job log names the failing test and shows the assertion. The four backend parts always run to the end, so one failure does not hide another.

## Tests that are known to fail

Three frontend tests fail until the open pull requests that fix them are merged:

| Test | Issue | Fixed by |
| --- | --- | --- |
| `src/observability.test.ts` | #1 | #59 |
| `src/hooks/useNetworkDetection.test.tsx` | #14 | #60 |
| `src/components/__tests__/Dashboard.test.tsx` | #16 | #61 |

Remove this section once they are in.
