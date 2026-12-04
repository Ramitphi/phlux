# WP-13a: reference prices (Chainlink primary, Pyth backup, cross-check)

- **Asked (orchestrator brief):** `reference/chainlink` (`latestRoundData` + `decimals`, prefer the Base 24/7 feed, `marketOpen` from feed hours + staleness vs heartbeat, null when no feed); `reference/pyth` (Hermes with `Authorization: Bearer PYTH_API_KEY`, unavailable without the key, handle `conf`/`expo`); `crosscheck.ts` `referencePrice(asset, sources)` with `divergenceBps` and `divergent` above 100 bps; offline vitest; live smoke script.
- **AI produced:** `chainlink/{data,session,index}.ts`, `pyth/{data,index}.ts`, `crosscheck.ts`, `test/reference/*.test.ts`, `scripts/smoke-reference.ts`. Feed addresses and Pyth ids copied from spike WP-06 (`spikes/wp-06-data/out/*.json`).
- **Decisions:**
  - Chainlink feed order per ticker: Base 24/7 → Base 24/5 (Coinbase token) → Ethereum 24/5 (underlying). A failed or non-positive read falls through to the next feed.
  - `marketOpen`: outside the 24/5 session (Fri 20:00 → Sun 20:00 ET) = `false`; in session and within heartbeat = `true`; in session but stale = `null` (holiday or outage; no onchain flag exists). A stale 24/7 feed is `null` at any time.
  - Pyth: queries the regular-session and 24/7 ids together; regular feed fresh (≤120 s) = open and used, otherwise the 24/7 price with `marketOpen: false`. All errors return `null`.
  - Cross-check: sources in priority order; primary = first that answers, divergence vs the second, relative to the primary.
  - `test/registry.test.ts` is left untouched (PR #22 makes its stub lines generic). Until #22 lands, its `loadReferenceSources() → []` assertion fails on this branch. The `['chainlink', 'pyth']` assertion lives in `test/reference/registry.test.ts`.
- **Human:** pending review/merge.
