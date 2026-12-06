# Uniswap developer feedback

What we hit while building Phlux on the **Uniswap Trading API** (`/v1/quote`, `/v1/swap`) and the **Universal Router + Permit2** on Ethereum, Base, Robinhood Chain and Arbitrum. The integration links are in the [README](README.md#uniswap-integration-file-links).

## What worked well
- **One API for four chains.** The same `/quote` + `/swap` code quotes Ethereum, Base, Robinhood Chain and Arbitrum just by changing the chain id. Adding Arbitrum was a config change ([spike WP-38](spikes/wp-38-arbitrum/)).
- **Robinhood Chain coverage on day one.** The API routed Robinhood stock tokens and Ondo tokens through v3 and v4 pools, including StablePair hooked pools, and Robinhood Chain ended up as our cheapest venue (round trip 0.1–0.2%, gas ≈ $0.01).
- **Gas in USD in the quote** (`gasFeeUSD`) made our all-in price model (`price × (1 + (gas + bridge) / size)`) easy to build.
- **Typed error codes** (`NoRouteFoundError` etc.) made it straightforward to map failures to stable error kinds.

## Friction and suggestions
1. **Smart-contract swappers aren't a first-class path.** Our swapper is a vault contract, which can't sign the EIP-712 Permit2 message the docs lead with. Leaving out the signature works (the calldata then pulls via `Permit2.transferFrom` with an on-chain allowance), but we only learned that by experiment. *Suggestion:* a documented "contract swapper" mode, e.g. `permitMode: 'allowance'`, plus a note on which approvals the contract must hold.
2. **The swap pays the quote's `swapper`.** To rank venues we quote with a placeholder swapper, so before executing we must re-quote with `swapper = vault`, and the executed price can drift from the ranked one. *Suggestion:* let `/swap` take a `recipient` override, or document clearly that the quote binds the recipient.
3. **`priceImpact` is meaningless on hooked v4 pools.** On Base (most pools are v4 with the dynamic-fee hook) and BNB we saw values like `-100`, `-72.89` and `90.87`. We now ignore it when any pool in the route has a hook and compare against a Chainlink reference instead. *Suggestion:* return `null` (or a flag) for routes through hooked pools.
4. **No way to force CLASSIC routing.** `routingPreference` only accepts `BEST_PRICE` / `FASTEST`. A vault can't fill a UniswapX order, so we pass `protocols: ['V2','V3','V4']` and treat any non-CLASSIC response as unsupported. An explicit `routing: 'CLASSIC'` option would make the intent obvious.
5. **`slippageTolerance` must be a JSON number.** A string like `"0.5"` is rejected. Accepting both, or naming the field and the expected type in the error, would save a debugging round.
6. **Look-alike tokens.** There are many fake "GOOGLon" contracts on Ethereum and hundreds of GOOGL meme tokens on Robinhood Chain. The API will happily quote any of them. A "verified tokenized stock" list (issuer + address per chain), or a token-list flag, would save every builder the same research.
7. **Thin pools and outliers.** On Robinhood Chain one thin pool briefly returned a price far off the market. We added an outlier filter against Chainlink. A liquidity or confidence field per route would help agents decide when not to trust a quote.
8. **Rate limits.** We hit 429s during parallel spikes. Documenting the per-key limits and returning `Retry-After` would make back-off easier.
9. **Universal Router addresses per chain.** We collected the v2 / v2.1.2 router addresses per chain by hand for our on-chain allowlist ([`ChainConfigs.sol`](contracts/script/ChainConfigs.sol)). One machine-readable deployments file covering every chain, including Robinhood Chain, would help.

## Overall
For a cross-chain price-comparison agent the Trading API was the right abstraction: one integration covers four chains and the result is good enough to compare against Hedera venues. The main gap is first-class support for **contract and agent swappers**, which is exactly what agentic apps need.
