# AI Provenance Log

ETHGlobal requires builders to disclose how AI was used and to separate AI output from human decisions. This file is updated with every work session.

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
| Tier-1 chains: Ethereum + BNB (Ondo via Uniswap) + Hedera control plane | AI proposed from research, pending Day-1 verification | See docs/CHAINS.md |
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

**Human review:** the builder reviews these docs before code begins. Changes will be logged in the next session.
