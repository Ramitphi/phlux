# policy

Pure, deterministic pre-trade policy engine (WP-14). `evaluate(...)` → `{ decision, reasons, violations }`.

- Mirrors `PhluxVault` caps exactly: USDC 6-decimal units, caps only on buys (`tokenIn == USDC`), fixed UTC day bucket `floor(unix / 86400)`.
- Precedence: `reject` (paused, asset/issuer not allowed) > `escalate` (trade/daily cap) > `wait` (quote, slippage, premium, reference; `escalate` if `urgent`) > `execute`.
- `ownerApproved` intents run via `ownerExecute` (`executor: 'owner'`): caps and pause are skipped, allowlists and market checks are not.
- `toVaultPolicy(policy)` → the vault's `Policy` struct (bigint USDC units).
