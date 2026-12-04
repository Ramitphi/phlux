# Bounty Map: how each sponsor's tech is used in Phlux

> v0.1 · 2026-12-04 · requirements from [context/prizes-and-requirements.md](./context/prizes-and-requirements.md)

```
 User intent ──▶ Gemini agent ──▶ quotes on 4 chains ──▶ pick best ──▶ trade from user's vault ──▶ log + identity
                  │                    │                                │                         │
                  │              [UNISWAP] Trading API           [UNISWAP] swap calldata     [HEDERA] HCS decision log
                  │              ETH · BNB · Base · Robinhood     (Bloxchain guardrails*)     [ENS] alice.phlux.eth
                  └── [HEDERA] agent account, scheduler, treasury swap on SaucerSwap
```
`*` = stretch

---

## 1. Hedera: Smartest DeFi Agent ($7,000) · PRIMARY

**Why it fits:** Phlux's core is an agent that *decides*: which chain, which issuer, buy now or wait, relocate or not. It doesn't just follow a fixed rule.

| Hedera piece | How Phlux uses it | Where |
|---|---|---|
| **Agent account** | Each Phlux agent has its own Hedera account (identity + fee payer) | `agent/hedera/account.ts` |
| **HCS (Consensus Service)** | One topic per agent. Every decision is posted as JSON: intent, reference price, all quotes, chosen chain, LLM reasoning, tx hashes. The UI's activity timeline reads from it via the Mirror Node. | `agent/hedera/hcs.ts`, `web/app/activity` |
| **Schedule Service / scheduler** | Recurring cash-rebalance and relocation checks | `agent/scheduler.ts` |
| **DeFi action on Hedera** (required) | The agent manages its own **operating treasury** on Hedera: it decides when to swap HBAR ↔ USDC on **SaucerSwap** to keep its fee runway within limits | `agent/hedera/treasury.ts` |
| *Upgrade:* **SODAX intent SDK** | Buy a stock from Hedera USDC via an intent. This would make Hedera a real trading venue | stretch |
| *Extra:* **ERC-8004 / HCS-14 identity** | Register the agent and link it from its ENS name | stretch |

**Requirements checklist**
- [ ] AI agent decides on and executes ≥1 DeFi action on Hedera mainnet (SaucerSwap treasury swap)
- [ ] README: setup, architecture, **how the agent decides** (decision model from ARCHITECTURE.md §3)
- [ ] Video ≤ 5 min showing a decision and the action

**Extra points we hit:** live data (Chainlink equity prices + live quotes) ✅ · guardrails (vault caps, owner approval above limit) ✅ · decision audit trail on HCS ✅ · multiple agents (one agent per user) ✅ · onchain identity (stretch) · pays for data via x402 (not planned).

⚠️ **Weak spot:** the smart decisions happen across Ethereum, BNB, Base and Robinhood Chain. On Hedera itself the DeFi action is a treasury swap. We address this by making Hedera clearly the agent's brain and memory (account, HCS log, scheduler), by making the treasury swap a genuine agent decision, and, if time allows, by adding SODAX so Hedera also trades stocks.

---

## 2. Uniswap Foundation: Build with Uniswap ($3,000) · PRIMARY

**Why it fits:** Uniswap is the main execution layer for tokenized stocks: Ondo on Ethereum and BNB, and both Ondo and Robinhood tokens on Robinhood Chain (~99% of DEX liquidity there).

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

## 3. ENS: Best Integration of AI Agents with ENSv2 ($5,000) · PRIMARY

**Why it fits:** Each user's agent manages vaults on 4 chains plus a Hedera account and an HCS log. ENS gives it **one name that ties all of these together**, and the app uses that name to find them.

| ENS piece | How Phlux uses it |
|---|---|
| **Parent name** `phlux.eth` | Owned by the project; each agent is a **subname** `<user>.phlux.eth`, created at onboarding |
| **Agent text records** (ENSIP-26) | Capabilities, supported assets, agent card / endpoint, HCS topic ID |
| **Name-owned accounts** (ENSIP-28) | The vault address on each chain (Ethereum, BNB, Base, Robinhood) + Hedera account, with the owner's signed consent |
| **Payment preferences** (ENSIP-31) | "Pay me in USDC on these chains" (used for deposits) |
| **Agent registry verification** (ENSIP-25) | Links the name to its ERC-8004 / HCS-14 entry (stretch) |
| **Resolution in the app** | Portfolio, deposit and activity pages **look up vaults and the HCS topic through ENS** (nothing hard-coded), which makes ENS functional rather than cosmetic |

**Requirements checklist**
- [ ] Names registered and resolving on **mainnet** (bonus) or Sepolia
- [ ] No hard-coded values: everything the UI shows about an agent comes from ENS
- [ ] Working **live demo** (a video alone doesn't qualify)

⚠️ Check: `phlux.eth` availability and cost; mainnet subname gas per user (an offchain/L2 resolver is a fallback).

---

## 4. ParticleCS / Bloxchain: Best Governed Agentic App ($1,750) · STRETCH

| Bloxchain piece | How Phlux would use it |
|---|---|
| **Governed Account** (`@bloxchain/contracts` + `@bloxchain/sdk`) | Replaces our custom vault on one supported chain (ideally Base): agent = actor with limits, user = approver |
| **Review-before-settle** | Trades above the cap are held until the owner approves |

**Requirements:** a governed account on a supported network; a 2–4 min video showing **one allowed and one rejected** action onchain; root `FEEDBACK.md` section + the Bloxchain form.
Do this only if the core demo is done by Sunday morning.

---

## 5. Not targeted

| Bounty | Why not |
|---|---|
| Hedera: Most Profitable Agent | Needs real revenue from non-builder counterparties. Possible later: sell best-execution quotes to other agents via x402. |
| Tachi (Bitcoin Signet) | Unrelated chain |
| Continuity-track prizes | We're on From Scratch |

---

## 6. ETHGlobal finalist requirements (apply to all)
- [ ] Public repo with small, frequent commits ✅ in progress
- [ ] AI provenance log ✅ `docs/AI_PROVENANCE.md`
- [ ] Live URL judges can use without setup
- [ ] Video ≤ 4 min (covers Hedera ≤5 and Bloxchain 2–4)

## 7. One demo, every bounty

| Demo moment (≈3.5 min video) | Bounty shown |
|---|---|
| Create agent → `alice.phlux.eth` appears, resolving to 4 vaults + HCS topic | ENS |
| "Buy $50 of Google" → live quotes table across ETH/BNB/Base/Robinhood with gas and premium | Uniswap, Hedera (live data) |
| Gemini explains the choice → executes on the cheapest chain → explorer link | Uniswap, Hedera Smartest DeFi |
| Decision appears in the HCS log (HashScan link) | Hedera |
| "Buy $5,000" → rejected over the cap → owner approves | Hedera guardrails, Bloxchain* |
| Agent tops up its Hedera fee balance via SaucerSwap | Hedera (DeFi action on Hedera) |
| Background relocation: Ondo GOOGL rich vs Robinhood GOOGL → swaps | Uniswap v4, Hedera smartness |
