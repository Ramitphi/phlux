# Phlux: Architecture

> v0.2 · 2026-12-04 (OpenAI, Hedera mainnet, no BNB, x402 API) · see [PRD.md](./PRD.md) for scope, [CHAINS.md](./CHAINS.md) for chain choices.

## 1. Overview

```
                          ┌──────────────────────────────────────────────┐
   User (browser)         │                 Phlux Web App                │
   wallet: owner key ───▶ │  Next.js · wallet connect · intent box ·     │
                          │  quotes table · decision timeline · portfolio│
                          └───────────────┬──────────────────────────────┘
                                          │ REST / SSE (web = one API client)
                                          │ ◀── other AI agents: x402-paid HTTP API (§2.6)
                          ┌───────────────▼──────────────────────────────┐
                          │              Agent Service (Node/TS)         │
                          │                                              │
                          │  ┌────────────┐   tool calls  ┌───────────┐  │
                          │  │ OpenAI LLM │ ◀───────────▶ │  Tools    │  │
                          │  │ (planner)  │               │  layer    │  │
                          │  └────────────┘               └─────┬─────┘  │
                          │  Policy engine (offchain pre-check) │        │
                          │  Scheduler (rebalance/relocation)   │        │
                          └─────────────────────────────────────┼────────┘
            ┌──────────────────┬──────────────────┬─────────────┼──────────────┬───────────────┐
            ▼                  ▼                  ▼             ▼              ▼               ▼
   Uniswap Trading API   Price oracle      Bridge API      EVM RPCs       Hedera SDK        ENS
   (quotes + calldata)   (Chainlink/Pyth   (CCTP, LI.FI)   (Ethereum,     HCS topic =       *.phluxtrade.eth
   ETH, Base, RH         equity feeds)     cash rebalance  Base, RH)      decision log;     text records
                                                                          HSS schedules;
                                                                          SODAX stock buys;
                                                                          x402 settlement
                                                    │
                          ┌─────────────────────────▼────────────────────────┐
                          │  PhluxVault (one per user per chain, same addr)  │
                          │  owner = user · agent = Phlux agent key          │
                          │  allowlisted targets/tokens · per-trade & 24h    │
                          │  caps · minOut check · withdraw → owner only     │
                          └──────────────────────────────────────────────────┘
```

## 2. Components

### 2.1 Smart contracts (`contracts/`, Foundry)

**`PhluxVaultFactory`**
- Deployed at the **same address on every EVM chain** (deterministic deployer, same salt and bytecode).
- `createVault(owner, agent, config)` → CREATE2 with `salt = keccak(owner)`, so a user's vault has the same address everywhere. The UI and ENS can then publish a single address.

**`PhluxVault`**
```
owner        : user EOA (full control)
agent        : Phlux agent key (trade-only)
paused       : owner kill switch

allowedTarget[address]  : DEX routers, Permit2, bridge contracts
allowedToken[address]   : cash token (USDC; USDG on Robinhood Chain) + whitelisted stock tokens
maxTradeUsdc            : per-trade cap (in USDC units)
dailyCapUsdc            : rolling 24h cap on USDC spent by agent

execute(target, data, tokenIn, amountIn, tokenOut, minOut)  onlyAgent
  - require !paused, allowedTarget[target], allowedToken[tokenIn/out]
  - if tokenIn == USDC: enforce maxTradeUsdc and dailyCapUsdc
  - approve exact amountIn (via Permit2 for Uniswap Universal Router)
  - call target
  - require balanceOf(tokenOut) increase >= minOut      (output lands in vault)
  - reset approval; emit Executed(...)

bridgeCash(target, data, amount)  onlyAgent          // USDC rebalance
  - allowedTarget, daily bridge cap; emit Bridged(...)

withdraw(token, amount)          onlyOwner → owner
setPolicy(...), setAgent(...), pause()/unpause()   onlyOwner
```
Trades above `maxTradeUsdc` revert onchain. The agent escalates to the owner, who runs the trade with `ownerExecute` (WP-07c) or raises the cap for one transaction. This gives us the "allowed vs. rejected action" demo for free.

*Known limitation:* a bridge's calldata can't be fully verified onchain (receiver address). This is mitigated by allowlisting bridge contracts and a separate low daily bridge cap. It's documented in the security note.

*Forward-compatible hook (roadmap / stretch):* `settleFill(filler, amount, fillId)` lets the agent repay an allowlisted **Phlux filler** address (within caps) after it has observed delivery on another chain. The builder's float then covers only cash *shortfalls* on the cheapest chain. It is not needed for the MVP.

### 2.2 Agent service (`agent/`, TypeScript)

- **LLM:** OpenAI (Responses API, structured output); model set by `OPENAI_MODEL` (default `gpt-5.5`), with a deterministic parser as fallback. The LLM plans and explains; **it never signs**. All transactions go through deterministic code paths that re-check policy.
- **Tools:**

| Tool | Does |
|---|---|
| `parse_intent(text)` | NL → `{asset, side, notionalUsd, maxSlippageBps, urgency}` |
| `get_reference_price(asset)` | Oracle price + market status (open/closed, next open) |
| `get_quotes(asset, side, notional)` | For every accepted issuer token on Ethereum, Base and Robinhood Chain: a Uniswap Trading API quote; on Hedera: a SODAX quote. Solana: read-only Jupiter quote. |
| `estimate_gas_usd(chain, route)` | Gas × native-token price |
| `get_vault_balances(user)` | USDC + stock balances per chain |
| `rank_venues(...)` | **Deterministic** effective-price ranking (see §3) |
| `execute_swap(chain, quote)` | Builds calldata via the Uniswap API → `PhluxVault.execute` |
| `rebalance_cash(from, to, amount)` | LI.FI route → `PhluxVault.bridgeCash` |
| `log_decision(record)` | Submits a JSON decision record to the user's HCS topic |

- **Policy engine (offchain):** mirrors the vault caps so the agent can explain a refusal *before* a revert, and enforces quote freshness, max slippage and an allowed-asset list.
- **Scheduler:** every N minutes (cron on the host; Hedera Schedule Service for the onchain-scheduled Hedera action), it runs:
  1. a **cash-balance check**: if a chain's USDC is below target weight, plan a rebalance;
  2. a **relocation scan**: for each held asset, compare the bid on the chain it's held on with the ask on other chains; if the spread beats costs + buffer, propose sell-here/buy-there.

### 2.3 Hedera

- **Agent account** on **Hedera mainnet** (`HEDERA_NETWORK=mainnet`, the decided default): `0.0.10977024` (ECDSA), the agent's identity and fee payer.
- **HCS topic per agent**: append-only decision log. Each message is:
  ```json
  {"v":1,"agent":"alice.phluxtrade.eth","ts":"…","intent":"buy $200 GOOGL",
   "reference":{"src":"pyth","px":…,"marketOpen":false},
   "quotes":[{"chain":"base","px":…,"gasUsd":…,"effective":…}, …],
   "decision":"execute","chain":"base","reasoning":"…","tx":"0x…"}
  ```
- **DeFi action on Hedera:** stock buys via **SODAX** intent swaps (Hedera has no tokenized-stock AMM liquidity), ranked against the Uniswap venues. Fallback: the agent swaps HBAR ↔ USDC on SaucerSwap for its own treasury. See CHAINS.md §4.
- Optional: ERC-8004 / HCS-14 agent identity registration.

### 2.4 ENS

- Parent name `phluxtrade.eth`, registered via ENSv2 (`phlux.eth` was taken). Each user's agent is a subname, `<handle>.phluxtrade.eth`, issued via Durin (L2 registry on Base).
- Text records (following ENSIP-26/28/31 where applicable):
  - `agent.vault.eip155:1`, `agent.vault.eip155:8453`, `agent.vault.eip155:4663`: vault address per chain
  - `agent.hcs.topic`: the HCS decision-log topic ID
  - `agent.assets`: supported stock tokens
  - `agent.owner`: the owner address
  - payment preference: USDC (USDG on Robinhood Chain) on the listed chains
  - `url` / agent card endpoint
- The web app resolves everything via ENS (no hard-coded addresses), which satisfies the ENS "functional, not cosmetic" rule.

### 2.5 Web app (`web/`, Next.js on Vercel)

The web app is just another client of the agent API (§2.6). Pages: **Onboard** (connect → create agent: vaults + ENS + HCS topic) · **Invest** (intent box → live quotes table → agent reasoning → execute / approve) · **Portfolio** (per-chain holdings, unified value) · **Activity** (HCS-backed decision timeline with explorer links) · **Policy** (caps, assets, pause, withdraw).

### 2.6 Agent API (x402)

Any AI agent can use Phlux without the UI. The agent service exposes an HTTP API (`agent/src/api/`) and charges per request with x402 (`agent/src/payments/`):

| Endpoint | Paid | Does |
|---|---|---|
| `GET /v1/quote` | yes | Live pipeline: venues → reference → ranking → policy → HCS log |
| `GET /v1/preview/quote` | free (≤ $100) | Same ranking, for trying the API |
| `POST /v1/ask` | yes | Natural language → intent → live quote → explanation |
| `POST /v1/orders` | yes | Pay and deliver: SODAX buy on Hedera, delivered to the payer (in progress) |
| `/v1/agents` | — | ENS-backed agent directory (in progress) |
| `/.well-known/agent.json` | free | A2A agent card |

v1 payments: **Hedera USDC + HBAR** via the Blocky402 facilitator. Payment options are a config list, so enabling Base/CDP later is a config change. Hosting: a Vercel project for the API (root `agent`, bundled by `agent/scripts/vercel-build.ts`) and the Vercel project `phlux` for the web app (root `web`).

## 3. Decision model

For an order of size `S` USD of asset `X`, on each chain `c`:

```
q_c        = average execution price from the Uniswap quote (slippage included)
gas_c      = estimated gas in USD for the swap on c
rebal_c    = 0 if vault USDC on c ≥ S, else (bridge fee + time penalty)
effective_c = q_c × (1 + (gas_c + rebal_c) / S)
premium_c  = q_c / P_ref − 1          (P_ref = oracle price)
```

- **Reference:** Chainlink is primary (Base has 24/7 GOOGL/NVDA/TSLA feeds); Pyth is a cross-check when a key is present.
- **Deterministic code** computes and ranks `effective_c`. The **LLM** decides *whether and when* to act. For example, it can wait if every venue is at a premium while the market is closed and urgency is low, split the order, or escalate. It also explains the trade-off.
- **Relocation rule:** relocate X from A to B if `bid_A − ask_B > gas_A + gas_B + fees + buffer`. The LLM confirms with context, e.g. not right before the market opens when gaps are about to close anyway.

## 4. Key flows

**Onboard:** owner signs → factory deploys vaults on each chain (same address) → agent account + HCS topic created → ENS subname + records set.

**Invest:** intent → parse → reference price + quotes (parallel) → rank → LLM decision → policy check → `vault.execute` on the chosen chain → confirm → HCS log → UI update.

**Over-limit:** policy says over cap → the agent explains and escalates → the owner calls `ownerExecute` from the UI → logged as `approved_by_owner`.

**Background:** scheduler → cash-weight check → `bridgeCash` if needed → relocation scan → execute if the rule passes → HCS log.

## 5. Security model

| Threat | Control |
|---|---|
| Agent key stolen | Onchain caps + allowlists; funds can only be withdrawn to the owner; the owner can pause or rotate the agent instantly |
| LLM prompt injection / hallucination | The LLM can't sign. Execution params come from API quotes and deterministic ranking. Policy is re-checked in code and in the contract. `minOut` is enforced onchain. |
| Bad quote / MEV | Quote freshness check, slippage bound, UniswapX where available |
| Bridge misuse | Allowlisted bridge contracts, separate low daily bridge cap |
| Issuer transfer restrictions | Day-1 spike; fallback to a smart-account wallet |

Hackathon simplification: one agent key held by the backend (env secret). Roadmap: TEE-held keys, passkey approvals.

## 6. Repo layout (planned)

```
contracts/   Foundry: PhluxVault, PhluxVaultFactory, tests, deploy scripts
agent/       TS service: x402 API, tools, policy, scheduler, OpenAI client, HCS/ENS clients
web/         Next.js app
docs/        PRD, architecture, chains, AI provenance, context
FEEDBACK.md  Uniswap builder feedback
```

## 7. Tech choices

| Area | Choice | Why |
|---|---|---|
| Contracts | Solidity + Foundry | Fast tests, deterministic deploys |
| Agent | TypeScript, `openai` (OpenAI) | One language across agent + web; builder's LLM choice (switched from Gemini) |
| EVM client | viem | Typed, multi-chain |
| Hedera | `@hashgraph/sdk` (+ Hedera Agent Kit if useful) | HCS / HSS / accounts |
| Swaps | Uniswap Trading API (EVM) · SODAX (Hedera) | Ethereum, Base, Robinhood Chain; Hedera stock buys |
| Bridge | CCTP / LI.FI API | Cash rebalancing between EVM chains |
| Oracle | Chainlink (primary) + Pyth (cross-check) | Live reference price + market hours |
| Payments | x402 via Blocky402 (Hedera USDC/HBAR) | Agents pay per request without accounts |
| Hosting | Vercel: `phlux` (web, root `web`) + agent API project (root `agent`) | Live URL for judges |
