# Agentic Markets 2026: Prizes & Requirements (summary)

Summarised from the official ETHGlobal Agentic Markets prize page (PDF export provided by the builder on 2026-12-04).
Only the requirements relevant to Phlux are kept here. Always re-check the live page before submitting.

## ETHGlobal (all projects)

- Deadline: **Sunday, Dec 6, 2026, 12:00 PM EST**.
- Must submit: public repo with frequent, small commits; a **live URL** judges can use without setup; a demo video of **≤ 4 min**.
- AI usage must be disclosed (see [`../AI_PROVENANCE.md`](../AI_PROVENANCE.md)).
- Finalists (solo): 250 USDC + Finalist Pack ($828 off ETHGlobal Plus, hoodie, $10k AWS credits).

## Sponsor prizes open to the From-Scratch track

| Sponsor | Track | Pool | Key requirements |
|---|---|---|---|
| Hedera | Smartest DeFi Agent | $7,000 (4k/2k/1k) | AI agent decides on and executes ≥1 DeFi action **on Hedera** (testnet or mainnet). README covers setup, architecture and how the agent decides. Video ≤ 5 min showing a decision and the action. **Extra points:** reacts to live data, guardrails (spend limits / human approval), decision audit trail on HCS, multiple agents, pays for data via x402, ERC-8004 / HCS-14 identity. |
| Hedera | Most Profitable Agent | $7,000 (4k/2k/1k) | Agent with its own Hedera account that earns and spends; revenue/cost ledger on HashScan; revenue from **non-builder** counterparties. *Not a primary target for Phlux.* |
| ENS | Best Integration of AI Agents with ENSv2 | $5,000 (2k/1.5k/1k/500) | ENS must clearly improve agent identity/discoverability (not cosmetic). Names registered on **Sepolia or Mainnet** and resolving (mainnet = bonus). No hard-coded values. **Live demo required**: a video alone doesn't qualify. Useful ENSIPs: 25 (agent registry name verification), 26 (agent text records), 28 (name-owned accounts), 31 (payment preferences). |
| Uniswap Foundation | Build with Uniswap | $3,000 (1.5k/1k/500) | Any part of the Uniswap stack (API, v2/v3/v4, UniswapX, CCA, hooks). Public repo + **root `FEEDBACK.md`** + Uniswap Developer Feedback Form (https://developers.uniswap.org/hackathon-feedback). README must point to the exact files/lines of the integration. |
| ParticleCS (Bloxchain) | Best Governed Agentic App | $1,750 | Governed Account via `@bloxchain/contracts` + `@bloxchain/sdk`; 2–4 min video showing **an allowed and a rejected action** enforced onchain; root `FEEDBACK.md` + Bloxchain feedback form. *Stretch.* |
| Tachi | Best Agentic App on Bitcoin | $1,750 | Contract on Tachi (Bitcoin Signet). *Out of scope.* |

Continuity-only prizes (Built on Hedera $1k, Uniswap $2k) do not apply.

## Video length to target

ETHGlobal ≤ 4 min, Hedera ≤ 5 min, Bloxchain 2–4 min → **aim for 3–4 minutes**.
