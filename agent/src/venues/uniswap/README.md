# venues/uniswap

Uniswap Trading API venue on **Ethereum (1), Base (8453) and Robinhood Chain (4663)** (WP-11). Exports `venue: Venue` (kind `'uniswap'`), which the registry discovers automatically, and `createUniswapVenue(opts)` for tests or a custom `fetch`.

| File | What |
|---|---|
| `index.ts` | `quote()` → `POST /v1/quote`, `buildSwap()` → `POST /v1/swap`, error mapping |
| `data.ts` | API base URL, chain ids, cash token per chain, `SHARES_PER_TOKEN` snapshot (sources in comments) |
| `types.ts` | API response subset, `UniswapApiError`, local request/token extensions |
| `scripts/smoke.ts` | live read-only GOOGL quote on all 3 chains (not in CI) |

## Env

| Var | Default | Note |
|---|---|---|
| `UNISWAP_API_KEY` | `proxy-injected` | Sent as `x-api-key`. The network proxy replaces the placeholder with the real key. |

## Quote

- Cash leg: USDC on Ethereum/Base, **USDG** on Robinhood Chain (`data.ts`). `side: 'buy'` is cash → token, `'sell'` is token → cash, both `EXACT_INPUT` with `req.amountIn` in base units.
- `slippageTolerance` is sent as a **JSON number** in percent (`slippageBps / 100`); the API rejects strings.
- **Classic routing only**: `protocols: ['V2','V3','V4']` excludes UniswapX (`routingPreference` only accepts `BEST_PRICE`/`FASTEST`, so it can't force CLASSIC). A non-`CLASSIC` response throws `unsupported`.
- `avgPrice` = USD per **share**: cash units ÷ (token units × `sharesPerToken`). Cash is treated as $1. Price impact is included (it's in the output amount); the slippage tolerance is not (`minimumAmount` stays in `raw`).
- `sharesPerToken` comes from `token.sharesPerToken`, else `SHARES_PER_TOKEN[address]`, else 1. Coinbase B20 tokens expose `multiplier()` (WAD); the snapshot covers GOOGLc/AAPLc/NVDAc (TSLAc is 1.0).
- `gasUsd` = the API's `gasFeeUSD`.
- `priceImpactBps` is set **only** when routing is CLASSIC and no pool in the route has a v4 hook: the API's `priceImpact` is meaningless on hooked pools (spike WP-03).
- `raw` holds the full API response; `buildSwap` needs it.

## Errors

Every failure is a `UniswapApiError` with a stable `kind`: `no_route` (404 / `NoRouteFoundError`), `bad_request` (other 4xx), `unauthorized` (401/403), `rate_limited` (429), `server` (5xx), `network` (fetch threw/timeout), `unsupported` (chain not traded, or UniswapX routing). `status` and the API `errorCode` are kept.

## Swap and the vault (Permit2)

`buildSwap(quote, recipient)` posts the quote to `/v1/swap` and returns `{ chain, to, data, value }` for the Universal Router.

- The swap pays out to the quote's **swapper**, which must be the vault. Ranking quotes use a placeholder swapper, so `buildSwap` **re-quotes with `swapper = recipient`** first when they differ. The executed price can therefore differ slightly from the ranked one.
- No permit **signature** is sent. A vault can't sign EIP-712, so it uses the on-chain Permit2 allowance flow instead: the vault calls `token.approve(Permit2, amount)` and then `Permit2.approve(token, UniversalRouter, amount, expiration)` before `UniversalRouter.execute(...)`. Without a signature, the API returns calldata that pulls funds via `Permit2.transferFrom`. The Permit2 address is in the quote's `permitData.domain.verifyingContract`, and the router is the `to` of the swap.

## Smoke

```bash
cd agent && NODE_USE_ENV_PROXY=1 pnpm tsx src/venues/uniswap/scripts/smoke.ts
```

2026-12-04 output: `ethereum GOOGLon $293.36/share, gas $0.34, impact 107 bps · base GOOGLc $289.85, gas $0.0098, impact n/a (hooked) · robinhood GOOGL $289.84, gas $0.0069, impact 5 bps`.
