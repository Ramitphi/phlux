# venues/sodax

SODAX intents on Hedera (WP-12). Data and flow come from the WP-05 spike (`claude/wp-05-hedera`, `spikes/wp-05-hedera/`).

- `venue` (`kind: 'sodax'`, `supports('hedera')` only). `quote()` calls `POST https://api.sodax.com/v1/swaps/quote` (no key, no signing).
  - Buy: cash → stock. Orders under $100 pay in **HBAR**, which has no fixed cost. Larger orders pay in **USDC**, which has a ~$0.53 fixed cost. Use `quoteSodax(req, { input })` to force one.
  - USDC's fixed cost is reported in `gasUsd` and taken out of `avgPrice`, so the ranking formula `q × (1 + gas/S)` counts it once.
  - Sell: stock → USDC, using `req.amountIn` (stock base units).
  - Orders under $2 throw `BelowMinimumError`, and so does SODAX error code -23.
- `executeIntent({ quote, hederaSigner, recipientAccountId, dryRun = true })` builds the intent and submits it through `@sodax/sdk`.
  - `hederaSigner` is an `IEvmWalletProvider` over an **ECDSA** Hedera key.
  - The recipient must be **explicitly** associated with the output token.
  - A result of `ok` means relayed, not filled. Poll `sodax.swaps.getStatus`.
- `checkAssociation(accountId, tokenId)` checks association through the mirror node (`HEDERA_MIRROR_URL`, default mainnet public). Auto-association does not count.
- `scripts/smoke.ts` fetches a live read-only GOOGL quote: `cd agent && npx tsx src/venues/sodax/scripts/smoke.ts 10`.
