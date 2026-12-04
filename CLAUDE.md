# CLAUDE.md: rules for every agent session working on Phlux

Phlux is a solo hackathon build (ETHGlobal Agentic Markets 2026, deadline **Sun Dec 6, 12:00 PM EST**). One orchestrator session plans the work and starts sub-sessions, and each sub-session delivers **one small PR**. Read these before doing anything:

- Plan: `docs/PRD.md` · `docs/ARCHITECTURE.md` · `docs/CHAINS.md` · `docs/BOUNTIES.md`
- Process: `docs/WORKFLOW.md`

## Hard rules

1. **One concern per PR.** Aim for **≤ 300 changed lines** (lockfiles and generated files excluded). If the task grows, stop and split it; tell the orchestrator what remains.
2. **Small, atomic commits.** Each commit builds and makes sense on its own. Use Conventional Commits: `feat(contracts): …`, `fix(agent): …`, `docs: …`, `test: …`, `chore: …`.
3. **Branch from the latest `main`**, open the PR **into `main`**, and never push to `main` directly. Never force-push a branch someone else owns.
4. **Stay in scope.** Do only the work package you were given. Log anything else you notice under "Follow-ups" in the PR body.
5. **No secrets in the repo.** Keys come from environment variables (document them in `.env.example`). The Uniswap and Gemini keys are injected by the network proxy, so code should send a placeholder header and the proxy replaces it.
6. **Never hard-code** addresses, token lists or ENS data in UI or agent logic. Put them in a config module (`config/chains.ts`, `config/assets.ts`), sourced from official docs/deployments, with the source URL in a comment.
7. **Mainnet safety:** never broadcast a mainnet transaction unless the work package explicitly says so. Default to fork tests and dry runs.
8. **Tests:** contracts need Foundry tests; agent logic (ranking, policy) needs unit tests. Don't skip or delete tests to get green.
9. **AI provenance:** append a short entry to `docs/AI_PROVENANCE.md` in every PR: what was asked, what the AI produced, and what the human decided. ETHGlobal requires this.
10. **Uniswap bounty traceability:** when you touch Uniswap code, keep the "Uniswap integration" section of `README.md` updated with file and line links.

## PR description template

```
## What
<one paragraph>

## Why
Links: PRD §… / ARCHITECTURE §… / work package ID

## How to verify
<commands, expected output>

## Follow-ups
<out-of-scope items noticed>
```

## Repo layout

```
contracts/   Foundry (Solidity): PhluxVault, PhluxVaultFactory
agent/       TypeScript agent service: venues, ranking, policy, Hedera, ENS, Gemini
web/         Next.js app
config/      chain + asset registries (shared)
docs/        plan, workflow, provenance
spikes/      throwaway feasibility scripts + their findings (README per spike)
```

## Stack

Solidity + Foundry · TypeScript (Node 20+) · viem · `@hashgraph/sdk` · `@google/genai` (Gemini) · Next.js · pnpm workspaces.
