# AI Provenance Log

ETHGlobal requires builders to disclose how AI was used and to separate AI output from human decisions.

This file is the **index**, maintained by the orchestrator session. Each work-package PR adds its own detailed log in [`docs/provenance/WP-XX.md`](./provenance/) so parallel PRs never conflict.

**Tools used:** Claude Code (coding agent; research, docs, code), Gemini (the product's runtime agent LLM, not used for building).

## Who decided what

| Decision | Made by | Notes |
|---|---|---|
| Product idea: per-user agent that buys tokenized stocks at the best price across chains and arbitrages between them | **Human (builder)** | Original concept |
| Keep USDC on every chain and rebalance in the background (no bridging at trade time) | AI proposed, **human accepted** | |
| Per-user vault with the same address on every chain, instead of a pooled protocol vault or a solver float | AI recommended, **human accepted** | Pooled vault / solver float moved to roadmap |
| Mainnet (not testnet) | **Human** | |
| Gemini as the agent LLM | **Human** | |
| Solo build | **Human** | |
| Vault model: per-user vault on every chain for the MVP; shortfall filler from builder capital = stretch; full solver = roadmap | AI laid out options, **human chose** | Builder preferred the solver model long-term but chose per-user vaults to avoid fronting capital |
| Trading chains: **Ethereum, BNB Chain, Base, Robinhood Chain** | **Human chose** (after AI research incl. Base and Robinhood Chain) | Subject to Day-1 checks |
| Hedera = agent home (HCS log, scheduler, treasury DeFi action) unless stock liquidity exists | **Human decided**; AI research confirmed no tradable Hedera stock AMM liquidity | |
| Issuer-aware asset model (one stock, many issuer tokens) | AI proposed after finding Coinbase tokens on Base | |
| Add **SODAX on Hedera** as a 5th trading venue; Uniswap stays the execution layer for the other 4 | **Human proposed**; AI researched mechanics (Hedera token issued 1:1 against Robinhood tokens, SDK + HTTP API) | Pending the WP-05 spike |
| Orchestrator + sub-session workflow; one small PR per work package | **Human required**; AI wrote `CLAUDE.md` + `docs/WORKFLOW.md` | |
| Bounty targets: Hedera Smartest DeFi, Uniswap, ENS (+ Bloxchain stretch) | AI proposed, **human accepted** | |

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
