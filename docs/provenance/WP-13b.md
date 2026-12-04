# WP-13b: ranking engine

- **Asked (orchestrator brief):** pure, deterministic `rankQuotes({ quotes, reference, cashByChain, sizeUsd, rebalanceCost })` implementing ARCHITECTURE §3 (`effective = q × (1 + (gas + rebal)/S)`, inverted for sells), `premiumBps` vs reference, human-readable `reasons[]`; `relocationOpportunity` for the CHAINS.md §3 "same stock, different issuers" trade; tests on real WP-03 quotes.
- **AI produced:** `agent/src/ranking/{rebalance,format,rank,relocation,index}.ts`, `agent/test/ranking/{fixtures,rank.test,relocation.test}.ts`.
- **Decisions (AI, pending human review):**
  - Default rebalance estimator: CCTP for Ethereum↔Base = $0.05 + source gas; LI.FI = 0.25% + source gas (WP-06 `lifi.json`); anything touching Hedera = `Infinity`. Injectable for live LI.FI quotes.
  - A shortfall is funded from the single cheapest chain whose cash covers it; no multi-source top-ups. No funding source → `effectivePrice = Infinity`, ranked last, reason "unreachable".
  - Sells ignore cash (proceeds need no move): `effective = q × (1 − gas/S)`, higher first.
  - Reasons are prefixed with "Chain Symbol" (e.g. "Robinhood GOOGL") because one chain can list several issuers. Gas/fixed fee ≥ 50 bps of S is called out ("fixed fee" for SODAX).
  - Relocation compares per-share bid on the held token vs ask on any other token of the same asset (other chain **or** other issuer on the same chain). Same-chain buys are funded by the sale; cross-chain buys pay `rebalanceCost(A, B)` only when `cashByChain` shows B short (omit `cashByChain` to assume cash on B, per CHAINS.md).
  - Real data example: holding GOOGLon on Robinhood Chain (bid 289.487) vs Robinhood's own GOOGL (ask 289.253) nets ~6.9 bps after gas.
- **Human:** pending review/merge.
