# Phlux: Product Requirements Document

> **Status:** v0.2 · 2026-12-04 (builder decisions: OpenAI, Hedera mainnet, no BNB, x402 API, `phluxtrade.eth`) · solo build for ETHGlobal Agentic Markets 2026 (From-Scratch track)
> **One-liner:** *Tell your agent which stock you want. It buys it on whichever chain is cheapest right now, and keeps your position there.*

---

## 1. Problem

Tokenized US stocks (Ondo Global Markets, xStocks, Swarm, …) now trade 24/7 on many chains. The **same stock trades at different prices on different chains**. Each chain has its own pools, liquidity, gas costs and premium or discount to the real share price. The gaps are largest when the NYSE is closed.

Today an investor who wants "$500 of Google" has to:

1. know which chains list a Google token,
2. compare quotes by hand, including gas, slippage and premium/discount vs. the real share price,
3. hold stablecoins on the right chain at the right time, and
4. keep watching afterwards for chances to move the position somewhere cheaper.

Almost nobody does this, so people overpay.

## 2. Solution

Each user gets a **personal AI agent** with limited trading rights over the user's **own multi-chain vault**.

- The user says what they want in plain language ("put $500 into Google, max 1% slippage").
- The agent prices the order on every supported chain using the **all-in cost**: quote + slippage + gas, compared with a live oracle reference price.
- It executes on the best chain, using cash already sitting in the user's vault on that chain (USDC; **USDG on Robinhood Chain**, which has no Circle USDC). No bridging happens during the trade.
- In the background it:
  - **rebalances cash** between chains so USDC sits where it's likely to be needed, and
  - **relocates positions** when the same stock trades sufficiently richer on one chain than another. It sells on the rich chain and buys on the cheap chain, keeping the same exposure and pocketing the spread.
- Every decision, with its reasoning, is written to an **immutable audit log on Hedera Consensus Service (HCS)**.
- Each agent has an **ENS name** (e.g. `alice.phluxtrade.eth`) that publishes its vault addresses, supported chains and capabilities, so people and other agents can find and verify it.

## 3. Target user

- Non-US crypto-native investors who want tokenized-equity exposure and are already comfortable with self-custody.
- Secondary: other agents and apps that want a "best-execution for tokenized stocks" service, served by the **x402-paid agent API** (§6.5) with an A2A agent card.

## 4. Goals and non-goals

### Goals (hackathon)
- G1. Natural-language investing intent → executed onchain trade on the best venue, on **mainnet**.
- G2. Price comparison for the same stock across **Ethereum, Base and Robinhood Chain** (Uniswap) plus **Hedera** (SODAX), with a transparent all-in cost breakdown, across issuers (Ondo, Coinbase, Robinhood). BNB Chain was evaluated and dropped (not viable, see WP-03).
- G3. Non-custodial: funds stay in a vault owned by the user. The agent can only trade within onchain limits.
- G4. Every agent decision is auditable (HCS) and the agent is discoverable (ENS).
- G5. A live web app judges can use, plus a demo video of 2–4 minutes.
- G6. Any AI agent can use Phlux without the UI, paying per request with x402 (Hedera USDC/HBAR in v1).

### Non-goals (hackathon)
- A pooled protocol vault or protocol-owned liquidity (see §9 Roadmap).
- Bridging the stock tokens themselves.
- KYC'd primary minting/redemption with issuers. We use secondary DEX liquidity only.
- Leverage, shorting, options.
- Non-EVM execution (Solana) in v1. We may *read* Solana prices for comparison.

## 5. User stories

| # | As a… | I want to… | So that… |
|---|---|---|---|
| U1 | investor | connect my wallet and create my Phlux agent + vault | I have an agent that works for me only |
| U2 | investor | deposit USDC on one chain | I don't have to think about other chains |
| U3 | investor | type "buy $200 of Apple" | the agent finds the best chain and executes |
| U4 | investor | see *why* the agent picked a chain (quotes, gas, premium vs. oracle) | I can trust the decision |
| U5 | investor | set limits (max per trade, max per day, allowed stocks) | the agent can never go beyond what I allow |
| U6 | investor | approve trades above my limit with one click | large moves need my sign-off |
| U7 | investor | see my portfolio across all chains in one view | I know what I own and where |
| U8 | investor | withdraw at any time, only to my own wallet | I stay in control |
| U9 | anyone / other agent | resolve `alice.phluxtrade.eth` and read its vaults and capabilities | agents are discoverable and verifiable |
| U10 | judge | open the HCS topic and see every decision with its reasoning | the agent's behaviour is auditable |

## 6. Functional requirements

### 6.1 Vault (onchain, per user, per chain)
- FR1. One vault per user per chain, **same address on every EVM chain** (CREATE2 factory).
- FR2. Roles: `owner` (user) has full control; `agent` (Phlux agent key) can trade only.
- FR3. The agent may only call **allowlisted targets** (DEX routers, bridge) with **allowlisted tokens**.
- FR4. Per-trade and rolling 24h spend caps in USDC terms. Anything above them reverts.
- FR5. Swaps must produce ≥ `minOut` of the expected token *into the vault*. This is checked by balance delta.
- FR6. Withdrawals go only to `owner`. The owner can pause the agent or revoke it instantly, and can run over-cap trades itself via `ownerExecute`.

### 6.2 Agent (offchain, OpenAI-powered)
- The model is set by `OPENAI_MODEL` (default `gpt-5.5`); a deterministic parser is the fallback when the LLM is unavailable.
- FR7. Parses a natural-language intent into a structured order (asset, side, notional, slippage, urgency).
- FR8. Tools: `get_reference_price`, `get_quotes(chain, asset, side, size)`, `estimate_gas_usd`, `get_vault_balances`, `execute_swap`, `rebalance_cash`, `log_decision`.
- FR9. Ranks venues by **effective price** and explains the choice in plain language.
- FR10. Refuses or escalates (over-cap requests go to the owner) when the action breaks the user's policy or exceeds slippage, or when quotes are stale.
- FR11. Writes every decision (inputs, quotes, choice, reasoning, tx hashes) to HCS.
- FR12. A scheduled loop (every N minutes) checks for (a) cash imbalance across chains and (b) cross-chain relocation opportunities above a threshold.

### 6.3 Identity and discovery
- FR13. Each agent gets an ENS subname with text records: vault addresses per chain, supported assets, HCS topic, owner, and an agent card/endpoint.
- FR14. The UI and agent resolve agents via ENS, with nothing hard-coded.

### 6.4 Web app
- FR15. Wallet connect, create agent, deposit, chat-style intent box, decision timeline, cross-chain portfolio, policy settings, approvals, withdraw. The web app is just another client of the agent API.

### 6.5 Agent API (x402)
- FR16. Paid endpoints `GET /v1/quote`, `POST /v1/ask`, `POST /v1/orders` (pay and deliver via SODAX on Hedera); free `GET /v1/preview/quote` (≤ $100); `/v1/agents` (ENS); `/.well-known/agent.json` (A2A card).
- FR17. v1 payments: Hedera USDC + HBAR via the Blocky402 facilitator. Payment options are a config list, so Base/CDP can be switched on later.

## 7. Success metrics (demo)
- ≥ 1 real mainnet trade executed by the agent on the chain it chose, with explorer links.
- A visible price-comparison table for the same stock across ≥ 2 chains, with all-in costs.
- ≥ 1 rejected action (over policy) and ≥ 1 approved escalation.
- HCS topic with the full decision log, and an ENS name that resolves to the agent's records.

## 8. Bounty alignment

| Bounty | How Phlux qualifies |
|---|---|
| **Hedera: Smartest DeFi Agent** | AI agent makes cross-venue execution decisions; decision log on HCS; guardrails; reacts to live oracle data. ≥1 DeFi action on Hedera mainnet: stock buys via SODAX; x402 payments settle on Hedera. |
| **Uniswap: Build with Uniswap** | All EVM execution and quoting goes through the Uniswap Trading API / UniswapX on Ethereum, Base and Robinhood Chain. `FEEDBACK.md` at repo root. |
| **ENS: AI Agents with ENSv2** | ENS name per agent = its identity and its multi-chain account directory (ENSIP-26 / 28 / 31 records). |

## 9. Roadmap (post-hackathon)
1. **Shortfall filler (first step towards a solver).** When the user's cash on the cheapest chain is too low, Phlux's own float covers *only the shortfall* and is repaid from the user's cash on another chain. Needs builder capital, so it's a hackathon *stretch* only.
1b. **Full protocol solver float**: Phlux fills whole orders instantly from its own inventory; the user pays on their home chain (intent-based, like UniswapX/Across).
2. **Solana execution** (deepest xStocks/Ondo liquidity).
3. **x402 / A2A service**: v1 ships on Hedera (§6.5); next: Base/CDP payments and more A2A skills.
4. TEE-held agent keys; passkey approvals.

## 10. Risks and open questions

| Risk | Impact | Mitigation / check |
|---|---|---|
| Ondo tokens may restrict transfers to allowlisted addresses, so our vault contract might not be able to hold them | **Blocks design** | Day-1 spike: transfer a tiny amount to a fresh contract on mainnet. Fallback: smart-account wallet (Safe) or xStocks. |
| No liquid tokenized-stock venue on Hedera (**confirmed 2026-12-04**) | Hedera can't be an AMM venue | SODAX intent swaps make Hedera a trading venue (WP-05, WP-12). Fallback: the agent's own treasury action on SaucerSwap. |
| Thin liquidity → small orders only | Demo realism | Keep notional small; show slippage in reasoning. |
| Ethereum gas dominates small orders | Agent may always pick an L2 | That's correct behaviour. Show it in the demo. |
| Agent hot key compromise | Loss up to daily cap | Onchain caps, allowlists, withdraw-to-owner only, instant revoke. |
| Jurisdiction: tokenized stocks not available to US persons | Legal | Prominent disclaimer; the builder confirms eligibility. |
| 2-day solo timeline | Scope | Strict MVP (§4); stretch items only after the core demo works. |

## 11. Timeline

| When (EST) | Milestone |
|---|---|
| Fri Dec 4 | PRD/architecture ✅ · feasibility spike (quotes on 2 chains, token transfer to contract, Hedera venue) |
| Sat Dec 5 AM | Vault + factory contracts, tests, mainnet deploy |
| Sat Dec 5 PM | Agent loop (OpenAI + tools), Uniswap execution, HCS logging · mentor Zoom 1–3 PM |
| Sun Dec 6 early | Web UI, ENS names, deploy live URL |
| Sun Dec 6 by 11:00 | Video, README, FEEDBACK.md, submit (deadline 12:00 EST = 17:00 UTC) |
