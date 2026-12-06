# AI Provenance Log

ETHGlobal requires builders to disclose how AI was used and to separate AI output from human decisions.

This file is the **index**, maintained by the orchestrator session. Each work-package PR adds its own detailed log in [`docs/provenance/WP-XX.md`](./provenance/) so parallel PRs never conflict.

**Tools used:** Claude Code (coding agent; research, docs, code), OpenAI (the product's runtime agent LLM since WP-16, not used for building; Gemini was the original choice).

## Who decided what

| Decision | Made by | Notes |
|---|---|---|
| Product idea: per-user agent that buys tokenized stocks at the best price across chains and arbitrages between them | **Human (builder)** | Original concept |
| Keep USDC on every chain and rebalance in the background (no bridging at trade time) | AI proposed, **human accepted** | |
| Per-user vault with the same address on every chain, instead of a pooled protocol vault or a solver float | AI recommended, **human accepted** | Pooled vault / solver float moved to roadmap |
| Mainnet (not testnet) | **Human** | |
| Gemini as the agent LLM | **Human** | Later **switched to OpenAI by the human** (WP-16, 2026-12-04) |
| Solo build | **Human** | |
| Vault model: per-user vault on every chain for the MVP; shortfall filler from builder capital = stretch; full solver = roadmap | AI laid out options, **human chose** | Builder preferred the solver model long-term but chose per-user vaults to avoid fronting capital |
| Trading chains: **Ethereum, BNB Chain, Base, Robinhood Chain** | **Human chose** (after AI research incl. Base and Robinhood Chain) | BNB Chain later **dropped** (not viable, WP-03); see the 2026-12-04 rows below |
| Hedera = agent home (HCS log, scheduler, treasury DeFi action) unless stock liquidity exists | **Human decided**; AI research confirmed no tradable Hedera stock AMM liquidity | |
| Issuer-aware asset model (one stock, many issuer tokens) | AI proposed after finding Coinbase tokens on Base | |
| Add **SODAX on Hedera** as a 5th trading venue; Uniswap stays the execution layer for the other 4 | **Human proposed**; AI researched mechanics (Hedera token issued 1:1 against Robinhood tokens, SDK + HTTP API) | Pending the WP-05 spike |
| Orchestrator + sub-session workflow; one small PR per work package | **Human required**; AI wrote `CLAUDE.md` + `docs/WORKFLOW.md` | |
| Bounty targets: Hedera Smartest DeFi, Uniswap, ENS (+ Bloxchain stretch) | AI proposed, **human accepted** | Bloxchain later dropped (see below) |
| **Prizes (max 3):** Hedera Smartest DeFi Agent, ENS AI Agents with ENSv2, Build with Uniswap. Dropped: Hedera Most Profitable Agent, Bloxchain. Video 2–4 min, deadline Dec 6 17:00 UTC | **Human** | 2026-12-04 |
| **BNB Chain dropped.** Trading: Ethereum, Base, Robinhood Chain (Uniswap) + Hedera (SODAX); Solana read-only | **Human**, after WP-03 findings | 2026-12-04 |
| Cash token: USDC on Ethereum/Base, **USDG on Robinhood Chain** (no Circle USDC there), USDC/HBAR on Hedera | **Human** | 2026-12-04 |
| **LLM switched from Gemini to OpenAI**; model via `OPENAI_MODEL` (default gpt-5.5); deterministic parser as fallback | **Human** | WP-16 (#30) |
| **Hedera mainnet** by default (`HEDERA_NETWORK`); agent account `0.0.10977024` (ECDSA) | **Human** | Matches the other mainnet venues |
| ENS parent **`phluxtrade.eth`** via ENSv2 (`phlux.eth` taken); subnames `<handle>.phluxtrade.eth` via Durin on Base | **Human** registered the name | WP-20 |
| **x402-paid agent API** so any AI agent can use Phlux without the UI; v1 payments Hedera USDC + HBAR via Blocky402; options are a config list (Base/CDP later) | **Human** decided; AI researched x402 (WP-26) and built it (WP-27, WP-29, WP-16, WP-31) | The web UI is just another client |
| Over-cap trades: the agent stays bound by vault caps and escalates; the owner can execute via `ownerExecute` | **Human** | WP-07c |
| Reference prices: Chainlink primary (Base 24/7 GOOGL/NVDA/TSLA feeds), Pyth cross-check when a key exists; demo asset **GOOGL** | **Human** (WP-06 spike as input) | WP-13a |
| Hosting on **Vercel**: project `phlux` = web (root `web`); agent project = API (root `agent`, `agent/scripts/vercel-build.ts`) | **Human** | WP-24a |
| Parallel worker sessions, one small PR per work package, per-PR provenance; merges with "Merge pull request" (no squash) to keep history | AI proposed, **human required** | |

## Session log

### Session 1: 2026-12-04 (Claude Code)
**Human prompts (paraphrased):**
1. Shared the workshop briefing (`docs/context/hackathon-workshops-briefing.md`) for context.
2. Shared the ETHGlobal prize page PDF (summarised in `docs/context/prizes-and-requirements.md`).
3. Described the idea: "I want to invest in a tokenized stock (Google, Apple…); prices differ across chains; each user has an agent controlling their vault/portfolio that finds the cheapest price and keeps arbitraging across chains."
4. Asked: should vaults be per-user, protocol-maintained, or per-user-per-chain? What's feasible product- and tech-wise? Building solo, mainnet OK, Gemini.
5. Asked for the PRD + architecture + this log to be committed, plus an explanation of chain coverage.

**AI output:**
- Summaries of the workshop briefing and prize requirements, including corrections where the briefing disagreed with the official prize page.
- Web research on tokenized-stock availability (Ondo, xStocks, Swarm, HashPack/SODAX) and Circle CCTP coverage (sources in docs/CHAINS.md).
- A comparison of vault custody models (per-user / pooled / solver float) with a recommendation.
- Drafted `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/CHAINS.md` and this file.

6. Asked about other chains besides Ethereum/BNB, then specifically Base. The AI researched Robinhood Chain (Ondo + Robinhood tokens on Uniswap) and Base (Coinbase stock tokens, Chainlink feeds, Aerodrome liquidity).
7. Weighed the solver-float model, noted it needs the builder's capital, and settled on per-user vaults for the MVP.
8. Chose Ethereum, BNB, Base and Robinhood Chain; asked to check Hedera liquidity, with Hedera as the agent's home otherwise. The AI found none tradable (Swarm = redemption pool, SODAX = cross-chain intent routing).

**Human review:** the builder approved building per the plan.

### Session 1 (cont.): PR #2
- Builder merged PR #1 (plan docs).
- Builder asked about buying stocks on Hedera via SODAX and shared the Hedera SODAX case study (hedera.com is not reachable from this environment, so the AI used search results and SODAX docs instead).
- Builder required the AI to act as the orchestrator, with sub-sessions and small PRs. The AI added `CLAUDE.md` (rules every session loads) and `docs/WORKFLOW.md` (roles + work-package board WP-00…WP-25).

### Session 1 (cont.): PR #3
- Builder approved the orchestrated sub-session flow and asked for parallel execution with modular, conflict-free PRs that merge independently.
- AI added the merge-without-conflicts rules to `CLAUDE.md` (folder ownership, per-PR provenance files, self-contained spikes) and requested the network hosts the sessions need; the builder approved them in two batches.

### Session 1 (cont.): build waves 2–4 (2026-12-04)
- The orchestrator started parallel worker sessions, one work package each. The builder merged with "Merge pull request" (no squash): WP-02 (#4), spikes WP-03 (#9), WP-04 (#10), WP-05 (#8), WP-06 (#7), WP-26 (#11), then WP-10 (#14), WP-11 (#22), WP-12 (#21), WP-13a (#18), WP-13b (#20), WP-14 (#16), WP-15 (#19), WP-27 (#23), WP-28 (#17 via #27), WP-24a (#24 via #28), WP-29 (#26) and WP-16 (#30). Per-PR details are in [`docs/provenance/`](./provenance/).
- From the spike results the builder dropped BNB Chain, chose USDG as Robinhood Chain's cash token, and picked GOOGL as the demo asset.
- The builder added the x402 agent API (any AI agent can pay per request on Hedera), switched the LLM to OpenAI, made Hedera mainnet the default, registered `phluxtrade.eth`, chose Vercel hosting, and narrowed the prizes to three.
- First live result: a $50 GOOGL buy quoted on 4 venues (5 routes) against a Chainlink reference of ≈ $285.01. Robinhood Chain via Uniswap won at $285.70 all-in per share; Ethereum came last at $293.67 because gas dominates at $50. Decision: execute.
- The orchestrator recorded these decisions in the plan docs (WP-01c). Open at the time of writing: WP-07 (#5, #6), WP-07c (#12), WP-08 (#13), WP-21 (#15), WP-20 ENS (#32), WP-31 orders (#33).

### Session 1 (cont.): build waves 5–8 (2026-12-04 → 2026-12-06)
- **Agent API and UI.** Merged: WP-29b (#34), WP-32 (#36), WP-34 (#37), WP-23b (#38), WP-22 (#39), WP-23 (#40), WP-35 (#41), WP-33 Signal theme (#42), WP-29c HCS topic admin (#43), WP-20 ENS subnames (#32) and WP-31 SODAX orders (#33). The builder chose the light, square "Signal" theme.
- **Vaults and execution.** WP-17 executor (#44), WP-17b (#45), WP-09 deploy scripts + Base fork test (#46). The builder added Arbitrum One as a vault/cash chain (WP-38, #50–#52; quote-only for stocks) and asked for the factory on Base, Arbitrum and Robinhood Chain at once. **The builder deployed `PhluxVaultFactory` themself** from their own MetaMask wallets; the AI recorded the addresses (WP-40, #55).
- **Accounts and x402.** WP-36/36b accounts (#48, #49) and WP-37 x402 on Base USDC (#47): x402 is just another front door, with the EVM payer as the vault owner. The builder chose to test the manual web flow first and x402 later.
- **Vault activity.** WP-39/39b (#53, #54): HCS records tagged with owner/vault and a timeline on Portfolio.
- **One Buy button.** The AI twice drifted into separate "Create vault" / "Register name" / "Deposit" steps (#56, #58, #59). The builder rejected that and restated the original design: one Buy button, one signature, everything behind the scenes. The AI closed #58/#59 and rebuilt it as WP-43 (#61, server-side vault → ENS → fund → trade with a USDC permit) and WP-44 (#60, web). The builder decided the live switches are on by default (WP-45, #62) and allowed off-hours trading (WP-42, #57).
- **Keys.** The builder refused to share private keys. They put the admin and agent keys in Vercel themselves and granted the agent ENS resolver roles by signing `grantRootRoles` hex data in MetaMask; the AI only prepared calldata and verified `hasRootRoles` on-chain.
- **First mainnet one-click buy (2026-12-05):** vault created on Base, `p02f9be9d.phluxtrade.eth` registered, 0.0177 GOOGLc bought through Uniswap, with one wallet signature.
- **Agent handle and profile.** The builder asked for a required, prominent handle in the Buy flow and a public page per agent at `/<handle>` showing its ENS records: WP-46 (#63, web) and WP-47 (#64, ENS url → profile, owner → name lookup).
- **Submission docs.** The AI drafted this roll-up, the README (prize sections, pinned Uniswap file/line links, security model) and `FEEDBACK.md` from the spike and venue findings; the builder reviews before merging.
