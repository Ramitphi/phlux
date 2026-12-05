# WP-38b provenance: Arbitrum One deploy config (contracts)

**Session:** 2026-12-05, Claude Code worker sub-session, started by the orchestrator. PR B of WP-38, stacked on WP-09 (#46). PR A (config/agent + spike) is `docs/provenance/WP-38.md`.

## What was asked
Add an Arbitrum One `ChainConfig` to `contracts/script/ChainConfigs.sol` (USDC, Permit2, Universal Router, CCTP TokenMessenger, LI.FI diamond, verified stock tokens) with source URLs, and update `contracts/DEPLOY.md`: deploy order Base → Robinhood → Arbitrum, Ethereum skipped for now, with an Arbitrum cost estimate from a dry run. No transactions.

## What the AI produced
- `ChainConfigs.get(42161)`: cash token native USDC; targets Universal Router v2.1.2 + v2, Permit2, LI.FI diamond, CCTP `TokenMessengerV2`; token list **USDC only**, because the WP-38 spike found no stock token with a Uniswap route on Arbitrum.
- `contracts/test/ChainConfigsArbitrum.t.sol` (2 tests). The suite passes: 42 unit tests, plus the 5 Base fork tests.
- `contracts/DEPLOY.md`: deploy order, Ethereum skipped, a per-chain table, an Arbitrum section with a `cast codesize` pre-flight and the cost table.

**Judgment calls the AI made (for the human to review):**
- **The dry run used a local `anvil --chain-id 42161`, not `https://arb1.arbitrum.io/rpc`**, because this environment's network policy blocks every Arbitrum RPC. Deploy + config ≈ 2.84M gas and `createVault` ≈ 2.20M gas (forge estimates), about $0.10 and $0.08 at 0.01 gwei. Arbitrum's L1 data surcharge is not modelled, so the doc says to expect up to ~2× these numbers. The factory address matched Base's for the same `ADMIN`.
- For the same reason, the Arbitrum addresses were **not `cast codesize`-checked onchain**. Sources: the Universal Router from Uniswap's `deploy-addresses/arbitrum.json`, cross-checked as the `/swap` `to` the Trading API returned on 42161. The LI.FI diamond is the `transactionRequest.to` of a live LI.FI quote from 42161. USDC and `TokenMessengerV2` come from Circle's docs (TokenMessengerV2 is the same CREATE2 address on every EVM chain). DEPLOY.md makes the codesize check a step before broadcasting.
- Foundry 1.5.1 and solc 0.8.24 were installed from GitHub releases (binaries.soliditylang.org is blocked here).

## What the human decided
- Vault chains Base, Robinhood, Arbitrum; Ethereum skipped for vaults (builder decision in the brief).
- _Pending review of the PR._

## Uniswap integration
- Arbitrum Universal Router v2.1.2 / v2 and Permit2 in the vault target allowlist: [`contracts/script/ChainConfigs.sol#L84-L86`](../../contracts/script/ChainConfigs.sol#L84-L86), [`#L113-L117`](../../contracts/script/ChainConfigs.sol#L113-L117)

## Key files
`contracts/script/ChainConfigs.sol`, `contracts/test/ChainConfigsArbitrum.t.sol`, `contracts/DEPLOY.md`
