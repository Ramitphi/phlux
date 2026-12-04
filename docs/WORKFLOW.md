# Build workflow: orchestrator + sub-sessions

## Roles

| Role | Who | Responsibilities |
|---|---|---|
| **Builder** | Human | Product decisions, merges PRs, funds wallets, provides keys via secure forms |
| **Orchestrator** | Main Claude Code session | Keeps the plan, splits work into packages, starts sub-sessions, reviews each PR against the plan, keeps provenance up to date |
| **Worker** | Claude Code sub-session | Delivers exactly one work package as one small PR, following `CLAUDE.md` |

## Lifecycle of a work package

1. The orchestrator writes the package: ID, goal, scope, files, done-criteria, links to plan sections.
2. The orchestrator starts a sub-session with that brief.
3. The worker branches from `main`, implements it, commits in small steps, and opens a PR into `main`.
4. The orchestrator reviews it for scope, size, tests, secrets, and plan conformance, and requests changes if needed.
5. The builder merges.
6. The orchestrator updates this board.

Packages that touch different folders can run in parallel. Packages that depend on each other wait for the earlier one to merge.

## Folder ownership (conflict-free parallel work)

| Owner | Folders / files |
|---|---|
| Orchestrator | `README.md`, `CLAUDE.md`, `docs/*.md` |
| WP-02 | root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, lint/format config, root `.env.example`, `config/` scaffold + `config/src/types.ts` |
| WP-03…06 | `spikes/wp-0X-*/` (one folder each, self-contained) |
| WP-07…09 | `contracts/` |
| WP-10…19 | `agent/src/<module>/` (one module folder per package) |
| WP-20 | `agent/src/ens/` |
| WP-21…23 | `web/src/app/<route>/` (one route per package) |
| everyone | their own `docs/provenance/WP-XX.md` |

## Waves

- **Wave 1 (parallel now):** WP-02, WP-03, WP-04, WP-05, WP-06, WP-07. They touch disjoint folders.
- **Wave 2 (after WP-02 merges):** WP-10, WP-14, WP-21, and WP-08 after WP-07.
- **Wave 3:** adapters and engine (WP-11…WP-15, WP-19), then planner/executor/UI.

## Work package board

Status: ⬜ todo · 🟨 in progress · 🟦 in review · ✅ merged

| ID | Package | Depends on | Status |
|---|---|---|---|
| WP-00 | Plan docs (PRD, architecture, chains, bounties) | — | ✅ #1 |
| WP-01 | Workflow rules (`CLAUDE.md`, this file) + SODAX venue in plan | WP-00 | ✅ #2 |
| WP-01b | Conflict-free parallel rules (ownership, per-PR provenance) | WP-01 | 🟦 |
| WP-02 | Monorepo scaffold (pnpm workspaces, `config/`, lint, `.env.example`) | WP-01 | 🟨 |
| WP-03 | Spike A: stock token addresses + Uniswap quotes on ETH/BNB/Base/Robinhood | — | 🟨 |
| WP-04 | Spike B: can a contract hold Ondo / Coinbase / Robinhood tokens? (fork test) | — | 🟨 |
| WP-05 | Spike C: Hedera (SODAX `/tokens` + test swap, SaucerSwap, HCS topic) | — | 🟨 |
| WP-06 | Spike D: Chainlink equity feeds, LI.FI ETH↔BNB quote, ENS name check | — | 🟨 |
| WP-07 | `PhluxVault` contract + tests (generic ERC-20s; WP-04 informs token quirks later) | — | 🟨 |
| WP-08 | `PhluxVaultFactory` (CREATE2, same address) + tests | WP-07 | ⬜ |
| WP-09 | Deploy scripts (fork → mainnet) | WP-08 | ⬜ |
| WP-10 | Agent skeleton + config loading + venue interface | WP-02 | ⬜ |
| WP-11 | Uniswap venue adapter (quote + swap calldata) | WP-03, WP-10 | ⬜ |
| WP-12 | SODAX venue adapter (Hedera) | WP-05, WP-10 | ⬜ |
| WP-13 | Reference price + ranking engine (deterministic) + tests | WP-06, WP-10 | ⬜ |
| WP-14 | Policy engine (mirrors vault caps) + tests | WP-10 | ⬜ |
| WP-15 | HCS decision logger + mirror-node reader | WP-05, WP-10 | ⬜ |
| WP-16 | Gemini planner (intent parsing, tool calling, explanations) | WP-11, WP-13, WP-14 | ⬜ |
| WP-17 | Executor: vault.execute via chosen venue | WP-09, WP-11 | ⬜ |
| WP-18 | Scheduler: cash rebalance + relocation scan | WP-16, WP-17 | ⬜ |
| WP-19 | Hedera treasury action (SaucerSwap HBAR↔USDC) | WP-05 | ⬜ |
| WP-20 | ENS: parent name, subname + records on onboarding | WP-06, WP-09 | ⬜ |
| WP-21 | Web: scaffold + wallet connect + onboarding | WP-02 | ⬜ |
| WP-22 | Web: invest screen (quotes table, reasoning, execute/approve) | WP-16, WP-21 | ⬜ |
| WP-23 | Web: portfolio + activity (HCS) + policy pages | WP-15, WP-21 | ⬜ |
| WP-24 | Deploy (web + agent host), README, FEEDBACK.md | all core | ⬜ |
| WP-25 | Stretch: shortfall filler · Bloxchain · ERC-8004 | core done | ⬜ |
