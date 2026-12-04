# Bounty Map: how each sponsor's tech is used in Phlux

> v0.2 · 2026-12-04 · **Submitting to 3 prizes (ETHGlobal max): Hedera Smartest DeFi Agent, ENS AI Agents with ENSv2, Build with Uniswap.** Requirements from [context/prizes-and-requirements.md](./context/prizes-and-requirements.md)

```
 User / any agent (x402) ──▶ OpenAI agent ──▶ quotes on 4 venues ──▶ pick best ──▶ trade ──▶ log + identity
        │                         │                 │                                │            │
  [HEDERA] x402 payment    [UNISWAP] Trading API  [HEDERA] SODAX              [UNISWAP] swap   [HEDERA] HCS log
  (USDC/HBAR, Blocky402)   ETH · Base · Robinhood  stock buy on Hedera         calldata         [ENS] alice.phluxtrade.eth
```

---

## 1. Hedera: Smartest DeFi Agent ($7,000) · ✅ SUBMITTING

**Why it fits:** Phlux's core is an agent that *decides*: which chain, which issuer, buy now or wait, relocate or not. It doesn't just follow a fixed rule.

| Hedera piece | How Phlux uses it | Where |
|---|---|---|
| **Agent account** | Hedera mainnet account `0.0.10977024` (ECDSA): identity + fee payer | `agent/src/hedera/` |
| **HCS (Consensus Service)** | One topic per agent. Every decision is posted as JSON: intent, reference price, all quotes, chosen chain, LLM reasoning, tx hashes. The UI's activity timeline reads from it via the Mirror Node. | `agent/src/hedera/hcs/`, `web/app/activity` |
| **Schedule Service / scheduler** | Recurring cash-rebalance and relocation checks | `agent/scheduler.ts` |
| **DeFi action on Hedera** (required) | **Buying stocks on Hedera via SODAX** (Hedera USDC → SODAX-issued stock token): Hedera is the 5th venue the agent ranks against Uniswap on 3 chains | `agent/src/venues/sodax/` |
| Fallback DeFi action | The agent manages its own **operating treasury**: it swaps HBAR ↔ USDC on **SaucerSwap** to keep its fee runway within limits | `agent/hedera/treasury.ts` |
| **x402 payments** | Agents pay for `/v1/quote`, `/v1/ask`, `/v1/orders` in Hedera USDC/HBAR via the Blocky402 facilitator | `agent/src/payments/` |
| *Extra:* **ERC-8004 / HCS-14 identity** | Register the agent and link it from its ENS name | stretch |

**Requirements checklist**
- [ ] AI agent decides on and executes ≥1 DeFi action on Hedera mainnet (SODAX stock buy; SaucerSwap treasury swap as fallback)
- [ ] README: setup, architecture, **how the agent decides** (decision model from ARCHITECTURE.md §3)
- [ ] Video (2–4 min, see §6) showing a decision and the action

**Extra points we hit:** live data (Chainlink equity prices + live quotes) ✅ · guardrails (vault caps, owner approval above limit) ✅ · decision audit trail on HCS ✅ · multiple agents (one agent per user) ✅ · onchain identity (stretch) · x402 payments on Hedera ✅.

✅ **Weak spot addressed (WP-05 passed, WP-12 merged):** with SODAX, the agent's core action (buying a stock) can happen on Hedera itself, ranked against the Uniswap venues. If the SODAX spike fails, we fall back to the SaucerSwap treasury action.

---

## 2. Uniswap Foundation: Build with Uniswap ($3,000) · ✅ SUBMITTING

**Why it fits:** Uniswap is the main execution layer for tokenized stocks: Ondo on Ethereum, Coinbase tokens on Base, and both Ondo and Robinhood tokens on Robinhood Chain (~99% of DEX liquidity there).

| Uniswap piece | How Phlux uses it | Where |
|---|---|---|
| **Trading API `/quote`** | Price every issuer token on every chain for each order; feeds the venue ranking | `agent/venues/uniswap.ts` |
| **Trading API `/swap`** (+ Permit2) | Builds calldata that `PhluxVault.execute` sends to the Universal Router | `agent/venues/uniswap.ts`, `contracts/src/PhluxVault.sol` |
| **UniswapX** | Used on Ethereum where offered (gasless, MEV-protected) | `agent/venues/uniswap.ts` |
| **v4 StablePair pools** (Robinhood Chain) | Cross-issuer swaps, e.g. Ondo GOOGL ↔ Robinhood GOOGL, when one trades rich | relocation logic |

**Requirements checklist**
- [ ] Public repo, open source
- [ ] Root **`FEEDBACK.md`** (honest developer feedback on the API)
- [ ] Submit https://developers.uniswap.org/hackathon-feedback with the link to FEEDBACK.md
- [ ] README links to the exact files and lines of the integration

---

## 3. ENS: Best Integration of AI Agents with ENSv2 ($5,000) · ✅ SUBMITTING

**Why it fits:** Each user's agent manages vaults on 3 EVM chains plus a Hedera account and an HCS log. ENS gives it **one name that ties all of these together**, and the app uses that name to find them.

| ENS piece | How Phlux uses it |
|---|---|
| **Parent name** `phluxtrade.eth` | Registered via ENSv2 (`phlux.eth` was taken); each agent is a **subname** `<handle>.phluxtrade.eth`, created at onboarding via Durin (L2 registry on Base) |
| **Agent text records** (ENSIP-26) | Capabilities, supported assets, agent card / endpoint, HCS topic ID |
| **Name-owned accounts** (ENSIP-28) | The vault address on each chain (Ethereum, Base, Robinhood) + Hedera account, with the owner's signed consent |
| **Payment preferences** (ENSIP-31) | "Pay me in USDC on these chains" (used for deposits) |
| **Agent registry verification** (ENSIP-25) | Links the name to its ERC-8004 / HCS-14 entry (stretch) |
| **Resolution in the app** | Portfolio, deposit and activity pages **look up vaults and the HCS topic through ENS** (nothing hard-coded), which makes ENS functional rather than cosmetic |

**Requirements checklist**
- [ ] Names registered and resolving on **mainnet** (bonus) or Sepolia
- [ ] No hard-coded values: everything the UI shows about an agent comes from ENS
- [ ] Working **live demo** (a video alone doesn't qualify)

✅ `phluxtrade.eth` registered. Subnames go through Durin on Base to keep per-user gas low.

---

## 4. Not submitting

| Bounty | Why not |
|---|---|
| Hedera: Most Profitable Agent | Dropped by the builder (max 3 prizes). The x402 API earns per request, but real third-party revenue is not proven yet. |
| ParticleCS / Bloxchain: Best Governed Agentic App | Dropped by the builder (max 3 prizes). Vault caps + `ownerExecute` escalation cover the guardrail story. |
| Tachi (Bitcoin Signet) | Unrelated chain |
| Continuity-track prizes | We're on From Scratch |

---

## 5. ETHGlobal finalist requirements (apply to all)
- [ ] Public repo with small, frequent commits ✅ in progress
- [ ] AI provenance log ✅ `docs/AI_PROVENANCE.md`
- [ ] Live URL judges can use without setup
- [ ] Demo video **2–4 min**
- [ ] Submit by **Sun Dec 6, 17:00 UTC** (12:00 PM EST · 22:30 IST)

## 6. One demo, every bounty

| Demo moment (≤ 4 min video) | Prize shown |
|---|---|
| "Buy $50 of Google" → live GOOGL quotes across 4 venues (Robinhood Chain, Base, Ethereum via Uniswap; Hedera via SODAX) vs. the Chainlink reference | Uniswap, Hedera (live data) |
| OpenAI explains why the cheapest all-in venue wins (Ethereum loses on gas at $50) | Hedera Smartest DeFi |
| Another agent calls `/v1/orders` and pays via x402 in Hedera USDC | Hedera |
| SODAX buy on Hedera; the stock token is delivered to the payer (HashScan link) | Hedera (DeFi action on Hedera) |
| The decision appears in the HCS log on HashScan | Hedera |
| `alice.phluxtrade.eth` resolves to the agent's vaults, HCS topic and agent card | ENS |
| "Buy $5,000" → over the vault cap → escalated to the owner → `ownerExecute` | Hedera guardrails |
