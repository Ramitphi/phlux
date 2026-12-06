# Phlux

**Pick a stock, click Buy. The Phlux agent buys it for your vault on whichever market is cheapest right now.**

Phlux is **one AI fund-manager agent** (`phluxtrade.eth`) that manages many user vaults. Each user owns a multi-chain vault with its own ENS name (`<handle>.phluxtrade.eth`) and its own on-chain rules; the agent trades each vault across markets only within that vault's rules. The user connects a wallet, picks a trade and clicks **Buy**: one signature, and everything else happens behind the scenes.

1. **Vault.** A per-user `PhluxVault` is created through `PhluxVaultFactory` (CREATE2, so the same address on Base, Arbitrum and Robinhood Chain).
2. **Vault name.** The vault is named `<handle>.phluxtrade.eth` on ENS, with records for the owner, the vault address on every chain, its manager (`phluxtrade.eth`) and a public profile page.
3. **Funding.** The single signature is an EIP-3009 signed transfer of the vault chain's cash (USDC on Base/Arbitrum, USDG on Robinhood Chain) **from the user straight to their vault contract**. No spending permission is granted to anyone; the agent only delivers the signed transfer.
4. **Trade.** The agent compares the *all-in* price of tokenized US stocks (Ondo, Coinbase, Robinhood tokens) on **Ethereum, Base and Robinhood Chain** (Uniswap Trading API) and **Hedera** (SODAX) against a Chainlink reference, then swaps on the best venue from the vault through the Uniswap Universal Router.
5. **Audit trail.** Every decision is logged to **Hedera Consensus Service** on mainnet.

**Between clicks, the agent keeps managing every vault.** Every 15 minutes ([`agent/src/scheduler`](agent/src/scheduler), triggered by [`.github/workflows/scheduler.yml`](.github/workflows/scheduler.yml)) it reads each vault's holdings on Base and Robinhood Chain, prices them on every market, and decides whether a **relocation** (sell where a position trades rich, buy the same stock where it's cheaper) or a **cash rebalance** pays after all costs. Above the threshold (default ≥ 1% and ≥ $10) it **moves the money**: same-chain sell → buy, or sell → bridge the cash to the same vault on the other chain (CCTP / LI.FI) → buy once it arrives. Every run, including "hold", is logged to HCS with the numbers. Kill switch: `REBALANCE_LIVE=false`.

Any AI agent can use the same features over an **x402-paid API**; the web app is just another client.

> Built during **ETHGlobal Agentic Markets 2026** (From-Scratch track).

| | |
|---|---|
| Web app | https://phlux.trade (Invest → Buy; vault profiles at `phlux.trade/<handle>`). Mirror: https://phlux-kappa.vercel.app |
| Agent API | https://api.phlux.trade (A2A card at `/.well-known/agent.json`). Mirror: https://phlux-fcm3.vercel.app |
| Vault factory | `0x29280D2DB68C4Ed9087C1f5DA64876c030A01199` on Base, Arbitrum and Robinhood Chain ([deployments](contracts/deployments/)) |
| ENS parent | `phluxtrade.eth` (Ethereum mainnet, ENSv2 Permissioned Resolver) |
| Hedera agent account | [`0.0.10977024`](https://hashscan.io/mainnet/account/0.0.10977024) (mainnet) |
| Hedera decision log (HCS) | [`0.0.10978123`](https://hashscan.io/mainnet/topic/0.0.10978123): every agent decision, on mainnet |

### Live results
- **2026-12-04, quote:** a $50 GOOGL buy against a Chainlink reference of ≈ $285.01. Robinhood Chain (Uniswap) won at **$285.70** all-in per share, ahead of Base ($285.80), Hedera/SODAX ($287.21) and Ethereum ($293.67, where gas dominates at $50).
- **2026-12-05, one-click buy on mainnet:** one wallet signature created vault `0x2382…7F77` on Base, registered `p02f9be9d.phluxtrade.eth`, funded the vault and bought **0.0177 GOOGLc** through Uniswap.
- **2026-12-06, ENS manager profile:** the agent wrote its records (agent-context, endpoints, Hedera account, HCS topic) to `phluxtrade.eth` ([Etherscan](https://etherscan.io/tx/0xf4f16e72f2a1db2573c0559591ce87bf77eb2ce2c7aa1ea6f0e71427b608c4a5)).
- **2026-12-06, Hedera DeFi action:** the agent ranked all venues, then associated its account `0.0.10977024` with SODAX GOOGL ([HashScan](https://hashscan.io/mainnet/transaction/0.0.10977024-1796563034-010430410)) and bought **0.0104 GOOGL on Hedera via SODAX** with 59.5 of its own HBAR ([HashScan](https://hashscan.io/mainnet/transaction/0.0.995584-1796563050-606342142)).
- **2026-12-06, fund-manager run:** the 15-minute loop checked the vault, found moving GOOGL from Base to Robinhood would net −$0.04 (−87 bps) after costs, and logged **hold** to HCS ([topic](https://hashscan.io/mainnet/topic/0.0.10978123)).

## How the agent decides
For an order of `S` USD, on each venue `c` (full model: [ARCHITECTURE §3](docs/ARCHITECTURE.md#3-decision-model)):

```
effective_c = q_c × (1 + (gas_c + rebal_c) / S)
```
- `q_c` = average execution price from the venue quote (slippage included), `gas_c` = gas in USD, `rebal_c` = 0 if the vault already has cash on `c`, else the bridge cost (CCTP or LI.FI).
- **Reference cross-check:** each quote is compared with the Chainlink price; quotes far off the reference are dropped as outliers.
- **Policy:** deterministic code ranks venues and checks caps, slippage and quote freshness. The LLM (OpenAI, with a deterministic fallback) explains the choice in plain English; it never signs.

## Security model
- **The vault is the user's.** Only the owner can withdraw, change the policy, or replace or revoke the agent. The agent key can only call `execute` on allowlisted targets (Universal Router, Permit2, CCTP, LI.FI) with allowlisted tokens, within daily USDC caps, and the vault checks `minOut` on its own balance.
- **One shared agent key (the "fund manager")** trades for every vault. A leaked agent key can trade within caps but can't withdraw.
- **The admin key** on the server can create vaults for users (the factory accepts the owner or the admin) and set the config for *new* vaults. It can't touch existing vaults' funds.
- **Kill switches:** `VAULTS_LIVE`, `ENS_REGISTER_LIVE`, `EXECUTE_LIVE`, `REBALANCE_LIVE` and `HEDERA_ACTION_LIVE` are on unless set to `"false"`; there are also daily limits on vault creations and ENS registrations.

## Use Phlux as an agent (x402)
Agents call the API and pay per request with [x402](https://x402.org): **USDC or HBAR on Hedera** (Blocky402 facilitator, paid to the agent's account `0.0.10977024`), plus **USDC on Base** (Coinbase CDP) when the CDP keys are configured. An agent gets the same service a person gets from the Buy button: `POST /v1/agent/buy` buys into the agent's own vault on the cheapest chain, and the fund manager then maintains that vault. Payment options are a config list ([`agent/src/payments/options.ts`](agent/src/payments/options.ts)).

| Endpoint | Paid | What it does |
|---|---|---|
| `GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=50` | yes | Live pipeline: venues → reference → ranking → policy → HCS log |
| `POST /v1/ask` | yes | Natural language in, ranked quote + explanation out |
| `POST /v1/agent/buy` | yes ($0.05 fee) | The one-click buy for agents: decide → vault → ENS name → fund (the agent's EIP-3009 transfer into its vault) → trade. A failed buy isn't charged |
| `POST /v1/buy` | signed transfer | The same one-click buy, used by the web app |
| `GET/POST /v1/accounts` | x402 or owner signature | Open a vault account, read it, submit trade intents |
| `POST /v1/orders` | x402 when `ORDERS_LIVE=true` (otherwise a priced preview) | Buy via SODAX on Hedera, delivered to the payer's Hedera account |
| `GET /v1/agents/:name`, `/v1/agents/by-owner/:owner` | free | Vault and agent directory backed by ENS |
| `GET /v1/preview/quote` | free (≤ $100) | Same ranking, for trying the API |
| `/.well-known/agent.json` | free | A2A agent card (capabilities, prices) |

## Prizes we're submitting to
- **Hedera: Smartest DeFi Agent.** The agent ranks Hedera (SODAX) against EVM venues, can buy stocks on Hedera mainnet, logs every decision to HCS ([`agent/src/hedera/hcs/logger.ts`](agent/src/hedera/hcs/logger.ts)), and accepts x402 payments that settle on Hedera. The agent's home is its own Hedera account; it decides and executes a buy on Hedera (SODAX) with its own HBAR, capped and admin-gated ([`agent/src/orders/hedera-action.ts`](agent/src/orders/hedera-action.ts)), with the decision and tx ids on HCS.
- **ENS: Best Integration of AI Agents with ENSv2.** The agent's identity is `phluxtrade.eth` (ENSIP-26 agent records: context, endpoints, Hedera account, HCS topic). Each vault it manages is `<handle>.phluxtrade.eth`, registered automatically in the Buy flow through the ENSv2 Permissioned Resolver ([`agent/src/ens/index.ts#L174`](agent/src/ens/index.ts#L174)). Its records ([`agent/src/ens/records.ts`](agent/src/ens/records.ts), ENSIP-26 keys where they exist) hold the owner, the vault address on every chain, its manager and a public profile page at `phlux.trade/<handle>`. A reverse record on the parent maps each owner to their vault name without log scans. The API resolves vaults, owners and the agent through ENS.
- **Uniswap: Build with Uniswap.** Every EVM quote and swap goes through the Uniswap Trading API, and the vault executes through the Universal Router with an on-chain Permit2 allowance. See the links below and [FEEDBACK.md](FEEDBACK.md).

## Uniswap integration (file links)
Pinned to commit [`021228c`](https://github.com/Ramitphi/phlux/tree/021228ccdc906f71252911dbbda55ff5a71878fe).

| What | Where |
|---|---|
| Trading API base URL, chain ids, cash tokens | [`agent/src/venues/uniswap/data.ts#L5-L48`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/src/venues/uniswap/data.ts#L5-L48) |
| HTTP client (`x-api-key`, typed errors) | [`agent/src/venues/uniswap/index.ts#L58-L87`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/src/venues/uniswap/index.ts#L58-L87) |
| `POST /v1/quote` (EXACT_INPUT, numeric slippage, classic routing) | [`agent/src/venues/uniswap/index.ts#L89-L149`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/src/venues/uniswap/index.ts#L89-L149) |
| `POST /v1/swap` (re-quote with `swapper = vault`, no permit signature) | [`agent/src/venues/uniswap/index.ts#L160-L185`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/src/venues/uniswap/index.ts#L160-L185) |
| Executor: re-quote, swap calldata, Universal Router + Permit2, `minOut` | [`agent/src/executor/index.ts#L231-L251`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/src/executor/index.ts#L231-L251) |
| Vault `execute` (Permit2 allowance flow, `minOut` on balance delta) | [`contracts/src/PhluxVault.sol#L156-L168`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/contracts/src/PhluxVault.sol#L156-L168) |
| Universal Router + Permit2 allowlist per chain | [`contracts/script/ChainConfigs.sol#L20-L117`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/contracts/script/ChainConfigs.sol#L20-L117) |
| Fork test: vault swap through the real Base Universal Router | [`contracts/test/fork/DeployBase.fork.t.sol`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/contracts/test/fork/DeployBase.fork.t.sol) |
| Quote spike (all chains, all assets) | [`spikes/wp-03-quotes/src/quotes.ts`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/spikes/wp-03-quotes/src/quotes.ts) |
| Tests | [`agent/test/venues/uniswap/uniswap.test.ts`](https://github.com/Ramitphi/phlux/blob/021228ccdc906f71252911dbbda55ff5a71878fe/agent/test/venues/uniswap/uniswap.test.ts) |

## Repo layout
```
contracts/   Foundry: PhluxVault, PhluxVaultFactory (+ fork tests, deployments/)
agent/       TypeScript agent API on Vercel (Hono): venues, ranking, policy, executor, buy, ENS, Hedera, x402
web/         Next.js app: Invest (one Buy button), Portfolio, Activity, agent profiles
config/      chain + asset registries with source links
spikes/      feasibility scripts and their findings
docs/        plan, workflow, AI provenance
```

## Run it
```bash
pnpm install
pnpm -r typecheck && pnpm -r test
pnpm --filter @phlux/agent dev    # agent API
pnpm --filter @phlux/web dev      # web app
cd contracts && forge test
```
Environment variables are listed in `.env.example` and each package's own `.env.example`.

## How this was built
The human builder made the product decisions. A Claude Code orchestrator session planned the work and ran parallel worker sessions, each delivering one small PR per work package. Every decision is logged in the [AI provenance log](docs/AI_PROVENANCE.md), and every PR adds its own record in [`docs/provenance/`](docs/provenance/).
