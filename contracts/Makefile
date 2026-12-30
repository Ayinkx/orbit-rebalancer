# Orbit Rebalancer Contract Makefile



# Default target
all: build

WASM = target/wasm32v1-none/release/portfolio_rebalancer.wasm

# Build the release WASM. `stellar contract build` also optimizes it. A plain
# `cargo build` is not enough: the Soroban SDK refuses to build that way.
build:
	stellar contract build
	@$(MAKE) hash

# Kept for scripts that call the old name
build-optimized: build

# Print the WASM hash
hash:
	@if [ ! -f $(WASM) ]; then \
		echo "$(WASM) not found. Build it first."; \
	elif command -v sha256sum >/dev/null 2>&1; then \
		echo "WASM hash: $$(sha256sum $(WASM) | cut -d' ' -f1)"; \
	else \
		echo "WASM hash: $$(shasum -a 256 $(WASM) | cut -d' ' -f1)"; \
	fi

# Run integration tests
test-integration:
	cargo test --features integration -- --nocapture

# Run testnet-specific integration tests
test-testnet:
	cargo test --features integration --test testnet_integration -- --nocapture

# Run tests
test:
	cargo test --features testutils

# Run gas/cost benchmarks
bench:
	cargo test --features testutils benchmark_

# Run benchmarks and emit JSON output for CI diffing
bench-json:
	cargo test --features testutils benchmark_ -- --nocapture 2>/dev/null | \
	awk '/^BENCHMARK_RESULT\|/ {split($$0, a, "|"); printf "{\"benchmark\":\"%s\",\"cpu\":%s,\"baseline_cpu\":%s,\"mem\":%s,\"baseline_mem\":%s}\n", a[2], a[3], a[4], a[5], a[6]}' | \
	jq -s '.' > bench_results.json 2>/dev/null || \
	cargo test --features testutils benchmark_ -- --nocapture 2>/dev/null | \
	grep '^BENCHMARK_RESULT|' | \
	sed 's/^BENCHMARK_RESULT|//' | \
	awk -F'|' '{printf "{\"benchmark\":\"%s\",\"cpu\":%s,\"baseline_cpu\":%s,\"mem\":%s,\"baseline_mem\":%s}\n", $$1, $$2, $$3, $$4, $$5}' > bench_results.json

# Clean build artifacts
clean:
	cargo clean
	rm -f *.wasm

# Deploy to testnet
deploy-testnet:
	@if [ -z "$(STELLAR_SECRET_KEY)" ]; then \
		echo "Error: STELLAR_SECRET_KEY environment variable is required"; \
		exit 1; \
	fi
	@if command -v stellar >/dev/null 2>&1; then \
		stellar contract deploy \
			--wasm target/wasm32v1-none/release/portfolio_rebalancer.wasm \
			--source $(STELLAR_SECRET_KEY) \
			--network testnet; \
	else \
		echo "Error: Stellar CLI is required for deployment"; \
		exit 1; \
	fi

# Deploy to mainnet (with confirmation)
deploy-mainnet:
	@echo "⚠️  WARNING: You are about to deploy to MAINNET!"
	@echo "This will use real XLM and cannot be undone."
	@read -p "Are you sure you want to continue? (y/N): " confirm && \
	if [ "$$confirm" = "y" ] || [ "$$confirm" = "Y" ]; then \
		if [ -z "$(STELLAR_SECRET_KEY)" ]; then \
			echo "Error: STELLAR_SECRET_KEY environment variable is required"; \
			exit 1; \
		fi; \
		if command -v stellar >/dev/null 2>&1; then \
			stellar contract deploy \
				--wasm target/wasm32v1-none/release/portfolio_rebalancer.wasm \
				--source $(STELLAR_SECRET_KEY) \
				--network mainnet; \
		else \
			echo "Error: Stellar CLI is required for deployment"; \
			exit 1; \
		fi; \
	else \
		echo "Deployment cancelled."; \
	fi

# Initialize deployed contract
init-contract:
	@if [ -z "$(CONTRACT_ID)" ]; then \
		echo "Error: CONTRACT_ID environment variable is required"; \
		exit 1; \
	fi
	@REFLECTOR_ADDR="$(REFLECTOR_ADDRESS)"; \
	if [ -z "$$REFLECTOR_ADDR" ]; then \
		REFLECTOR_ADDR="CDSWUUXGPWDZG76ISK6SUCVPZJMD5YUV66J2FXFXFGDX25XKZJIEITAO"; \
		echo "REFLECTOR_ADDRESS not set, using default mock/testnet address $$REFLECTOR_ADDR"; \
	fi; \
	stellar contract invoke \
		--id $(CONTRACT_ID) \
		--source $(STELLAR_SECRET_KEY) \
		--network $(STELLAR_NETWORK) \
		-- initialize \
		--admin $$(stellar keys address deployer) \
		--reflector_address $$REFLECTOR_ADDR

# Install required tools
install-tools:
	@echo "Installing required tools..."
	@if ! command -v stellar >/dev/null 2>&1; then \
		echo "Installing Stellar CLI..."; \
		cargo install --locked stellar-cli; \
	fi
	@if ! rustup target list --installed | grep -q wasm32v1-none; then \
		echo "Adding WASM target..."; \
		rustup target add wasm32v1-none; \
	fi

# Local Soroban testnet bootstrap for fresh clones
setup-testnet:
	@echo "Setting up local Soroban testnet prerequisites..."
	@if ! command -v rustup >/dev/null 2>&1; then \
		echo "Error: rustup is required (https://rustup.rs/)"; \
		exit 1; \
	fi
	@if ! rustup target list --installed | grep -q wasm32v1-none; then \
		echo "Adding WASM target..."; \
		rustup target add wasm32v1-none; \
	fi
	@if ! command -v stellar >/dev/null 2>&1; then \
		echo "Installing stellar-cli via cargo..."; \
		cargo install --locked stellar-cli; \
	fi
	@if ! stellar keys address deployer >/dev/null 2>&1; then \
		echo "Creating local deployer identity..."; \
		stellar keys generate deployer; \
	fi
	@if ! stellar network ls | grep -q '^testnet$$'; then \
		echo "Adding Soroban testnet network profile..."; \
		stellar network add testnet \
			--rpc-url https://soroban-testnet.stellar.org \
			--network-passphrase "Test SDF Network ; September 2015"; \
	fi
	@echo "Soroban testnet setup complete."
	@echo "Next steps:"
	@echo "  1) Fund deployer: stellar keys address deployer"
	@echo "  2) Build: make build"
	@echo "  3) Deploy: stellar contract deploy --wasm target/wasm32v1-none/release/portfolio_rebalancer.wasm --source deployer --network testnet"
	@echo "  For more commands, see docs/soroban-cookbook.md"

# Snapshot diff: compare two snapshot directories or files
# Usage: make snapshot-diff BEFORE=<path> AFTER=<path> [ARGS=--json]
snapshot-diff:
	@if [ -z "$(BEFORE)" ] || [ -z "$(AFTER)" ]; then \
		echo "Usage: make snapshot-diff BEFORE=<before-dir-or-file> AFTER=<after-dir-or-file> [ARGS=--json]"; \
		exit 1; \
	fi
	node ../scripts/snapshot-diff.mjs $(BEFORE) $(AFTER) $(ARGS)

# Help target
help:
	@echo "Available targets:"
	@echo "  build           - Build the contract"
	@echo "  build-optimized - Build with optimization"
	@echo "  test            - Run tests"
	@echo "  bench           - Run gas benchmark tests"
	@echo "  clean           - Clean build artifacts"
	@echo "  deploy-testnet  - Deploy to Stellar testnet"
	@echo "  deploy-mainnet  - Deploy to Stellar mainnet (with confirmation)"
	@echo "  init-contract   - Initialize deployed contract"
	@echo "  install-tools   - Install required tools"
	@echo "  setup-testnet   - Prepare local Soroban testnet tooling/profile"

# Contract release checklist
release-checklist:
	@echo "Release checklist: ../docs/RELEASE_CHECKLIST.md"
	@echo "Contract release steps:"
	@echo "  1) Build the WASM artifact with 'make build'"
	@echo "  2) Confirm the contract SBOM and attestation are present in CI"
	@echo "  3) Hand off backend deploy steps to the release owner"
	@echo "  4) Verify post-release health checks before closing the release"
