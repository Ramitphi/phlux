# Phlux

**Tell your agent which stock you want. It buys it on whichever chain is cheapest right now, and keeps your position there.**

Phlux gives every user a personal AI agent with limited trading rights over their own multi-chain vault. The agent:
- compares the *all-in* price of tokenized US stocks (Ondo, Coinbase, Robinhood tokens) on **Ethereum, Base and Robinhood Chain** (Uniswap Trading API) and **Hedera** (SODAX), against a live Chainlink reference price. Solana is read-only;
- explains its choice in plain English (**OpenAI**, with a deterministic fallback) and executes on the best venue;
- rebalances cash (USDC, or USDG on Robinhood Chain) and relocates positions when one chain trades rich;
- logs every decision to **Hedera Consensus Service** on Hedera mainnet;
- is discoverable through its **ENS name** (`<handle>.phluxtrade.eth`);
- can be used by **any AI agent over an x402-paid API**. The web UI is just another client.

> 🚧 Built during **ETHGlobal Agentic Markets 2026** (From-Scratch track). Work in progress.

### Live result (2026-12-04)
The live pipeline quoted a **$50 GOOGL buy** against a Chainlink reference of ≈ **$285.01**:

| # | Venue | All-in price / share |
|---|---|---|
| 1 | Robinhood Chain (Uniswap) | **$285.70** |
| 2 | Base, GOOGLc (Uniswap) | $285.80 |
| 3 | Robinhood Chain, GOOGLon (Uniswap) | $286.40 |
| 4 | Hedera (SODAX) | $287.21 |
| 5 | Ethereum (Uniswap) | $293.67 (gas dominates at $50) |

Decision: **execute** on Robinhood Chain.

## Use Phlux as an agent (x402)
Agents call the API directly and pay per request with [x402](https://x402.org). v1 accepts **USDC or HBAR on Hedera** through the Blocky402 facilitator. Payment options are a config list (`agent/src/payments/options.ts`), so adding Base USDC later is a config change.

| Endpoint | Paid | What it does | Status |
|---|---|---|---|
| `GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=50` | yes | Live pipeline: venues → reference → ranking → policy → HCS log | live |
| `GET /v1/preview/quote` | free (≤ $100) | Same ranking, for trying the API | planned |
| `POST /v1/ask` | yes | Natural language in, ranked quote + explanation out | live |
| `POST /v1/orders` | yes | Pay and deliver: buys via SODAX on Hedera, delivered to the payer | in progress |
| `/v1/agents` | — | Agent directory backed by ENS | in progress |
| `/.well-known/agent.json` | free | A2A agent card (capabilities, prices) | live |

## How the agent decides
For an order of `S` USD, on each venue `c` (full model: [ARCHITECTURE §3](docs/ARCHITECTURE.md#3-decision-model)):

```
effective_c = q_c × (1 + (gas_c + rebal_c) / S)
```
- `q_c` = average execution price from the venue quote (slippage included), `gas_c` = gas in USD, `rebal_c` = 0 if the vault already has cash on `c`, else the bridge cost.
- **Reference cross-check:** each quote is compared with the Chainlink price (Base has 24/7 GOOGL/NVDA/TSLA feeds); Pyth is a cross-check when a key is present. A venue far off the reference is flagged.
- **Policy:** deterministic code ranks venues and checks the user's caps, slippage and quote freshness. The LLM decides *whether and when* to act and explains it; it never signs. Requests over the vault caps escalate to the owner, who can execute them with `ownerExecute`.

## Prizes we're submitting to
- **Hedera: Smartest DeFi Agent.** The agent ranks Hedera (SODAX) against EVM venues, buys stocks on Hedera mainnet, and logs every decision to HCS; x402 payments settle on Hedera.
- **ENS: Best Integration of AI Agents with ENSv2.** Each agent is `<handle>.phluxtrade.eth` (parent registered via ENSv2, subnames via Durin on Base); the app resolves vaults and the HCS topic through ENS.
- **Uniswap: Build with Uniswap.** Every EVM quote and swap goes through the Uniswap Trading API on Ethereum, Base and Robinhood Chain.

## Uniswap integration (file links)
<!-- TODO: another PR fills in exact file + line links (see docs/provenance/*.md "Uniswap integration"). -->

## How this was built
The human builder makes the product decisions. A Claude Code orchestrator session plans the work and runs parallel worker sessions, each delivering one small PR per work package. Every decision is logged in the [AI provenance log](docs/AI_PROVENANCE.md), and every PR adds its own record in [`docs/provenance/`](docs/provenance/).

## Docs
- [Product requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Chain coverage & arbitrage model](docs/CHAINS.md)
- [Bounty map: how each sponsor is used](docs/BOUNTIES.md)
- [Build workflow](docs/WORKFLOW.md) · [AI provenance log](docs/AI_PROVENANCE.md)
- Context: [workshop briefing](docs/context/hackathon-workshops-briefing.md) · [prizes & requirements](docs/context/prizes-and-requirements.md)

## Disclaimer
Tokenized stocks are not available to US persons and are subject to jurisdictional restrictions. Hackathon software: not audited, not financial advice.
