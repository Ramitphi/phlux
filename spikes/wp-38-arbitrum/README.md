# WP-38 spike: tokenized stocks on Arbitrum One (42161)

**Question:** can Phlux trade GOOGL / AAPL / NVDA / TSLA stock tokens on Uniswap on Arbitrum One, so an
Arbitrum vault does more than hold cash?

**Verdict (2026-12-05): no.** None of the issuer tokens Phlux models (xStocks, Ondo) or Backed's
legacy tokens has a Uniswap route on 42161, even at $5 or from USDT/WETH. Arbitrum goes into
`config/` as a **cash/vault chain** (native USDC, CCTP) with `tradeable: false`.

Run: `npm run quotes` (no dependencies; Node ≥ 20; the Uniswap key is injected by the network proxy).
Output: [`out/arbitrum.json`](out/arbitrum.json).

## Method

1. Candidates: every token whose symbol or name matches the four stocks in LI.FI's Arbitrum token list
   (`GET https://li.quest/v1/tokens?chains=42161`). Arbiscan, Arbitrum Blockscout, issuer doc sites and
   Arbitrum RPCs are blocked by this environment's network policy, so LI.FI was the discovery source.
2. Live Uniswap Trading API `/quote`: $50 USDC (`0xaf88…5831`) → token, `BEST_PRICE`, protocols V2/V3/V4,
   then a sell-back of the received amount to measure round-trip cost.
3. Retried the failures with $5 USDC, $5 USDT and 0.002 WETH as input (all `NoRouteFoundError`).

## Results ($50 buy, 2026-12-05)

| Token | Issuer | Address | Uniswap $50 USDC→token |
|---|---|---|---|
| GOOGLx | xStocks (Backed) | `0xe92f673Ca36C5E2Efd2DE7628f815f84807e803F` | 404 `NoRouteFoundError` |
| AAPLx | xStocks | `0x9d275685dC284C8eB1C79f6ABA7a63Dc75ec890a` | 404 `NoRouteFoundError` |
| NVDAx | xStocks | `0xc845b2894dBddd03858fd2D643B4eF725fE0849d` | 404 `NoRouteFoundError` |
| TSLAx | xStocks | `0x8aD3c73F833d3F9A523aB01476625F269aEB7Cf0` | 404 `NoRouteFoundError` |
| TSLAon | Ondo | `0xB298bc2fAc7AEDA17FE0812323A98E6278a91557` | 404 `NoRouteFoundError` |
| bTSLA | Backed (legacy) | `0x14A5f2872396802C3Cc8942A39Ab3E4118EE5038` | 404 `NoRouteFoundError` |
| bNVDA | Backed (legacy) | `0xA34C5e0AbE843E10461E2C9586Ea03E55Dbcc495` | 404 `NoRouteFoundError` |
| rAAPL | "Reality Tokenized" | `0xaBa5e0C80e9f58E391214689fB342049C0d31892` | **routes**: ~$344/share, v3 0.05% pool, 0.1% impact, ~20 bps round trip, gas ≈ $0.008 |

Not found at all on Arbitrum: Robinhood's EU stock tokens (not in the LI.FI list; Robinhood's own
chain is where its tokens trade, already covered by `robinhood`), Ondo GOOGL/AAPL/NVDA, Dinari dShares
(permissioned, out of scope per docs/CHAINS.md).

## Why rAAPL is not adopted

- Only one of the four stocks, and not the demo stock (GOOGL).
- Unknown issuer: no official doc with the address could be reached from here (rule 6 needs a source
  URL), and its holdability (blocklist/permissioning, redemption) is untested.
- Recorded here so a later package can verify it if Arbitrum stock trading becomes a priority.

## Holdability

Not tested: moot without liquidity. For the record, xStocks on EVM chains carry an issuer blocklist
and pause (docs/CHAINS.md §1); contract holders are expected to work, but nobody verified it on 42161.

## Other values verified here

- **Arbitrum native USDC** `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` (6 decimals): Circle's list
  (https://developers.circle.com/stablecoins/usdc-contract-addresses), matching LI.FI's list, and the
  Trading API accepts it as the quote token on 42161 (the rAAPL route above).
- **Gas:** a USDC swap on Arbitrum quotes at ≈ $0.008, so `$0.01` source gas in `ranking/rebalance.ts`.
