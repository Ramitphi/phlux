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
9. **AI provenance:** every PR adds **its own new file** `docs/provenance/WP-XX.md`: what was asked, what the AI produced, what the human decided, and the key files. Never edit `docs/AI_PROVENANCE.md` (the orchestrator maintains it). ETHGlobal requires this.
10. **Uniswap bounty traceability:** when you touch Uniswap code, list the file and line links in your `docs/provenance/WP-XX.md` under "Uniswap integration". The orchestrator rolls these into `README.md`.

## Merge-without-conflicts rules (parallel sessions)

Many sessions run at the same time. Every PR must merge cleanly into `main` on its own, in any order.

11. **Stay inside the folders your work package owns** (listed in your brief). Create new files rather than editing shared ones.
12. **Orchestrator-only files**: `README.md`, `CLAUDE.md`, `docs/*.md` (PRD, ARCHITECTURE, CHAINS, BOUNTIES, WORKFLOW, AI_PROVENANCE). Workers never edit these; put suggested changes in your PR's "Follow-ups".
13. **Root workspace files** (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, lint/format config, `.env.example`, `.gitignore`) are owned by **WP-02**. Later packages that need a new env var add it to **their own** `<package>/.env.example`.
14. **Spikes are self-contained**: `spikes/wp-XX-<name>/` has its own `package.json` and lockfile (it is not part of the pnpm workspace), a `README.md` with findings, and machine-readable results in `spikes/wp-XX-<name>/out/*.json`. Later packages copy verified values into `config/` themselves.
15. **Contracts** live only in `contracts/` (Foundry project, its own `foundry.toml` and `lib/`).
16. **Depend on interfaces, not implementations.** Shared types live in `config/src/types.ts` (WP-02). If your package needs a type that doesn't exist yet, define it locally in your package and note the follow-up. Don't edit another package's files.
17. **Rebase on `main` before opening the PR.** If a conflict appears in a file you don't own, stop and report it; don't resolve it by editing someone else's file.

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
