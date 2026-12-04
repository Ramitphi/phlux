# Spike WP-03: stock token registry + Uniswap quote matrix

This spike finds verified token addresses for GOOGL, AAPL, NVDA and TSLA on Ethereum (1), BNB Chain (56), Base (8453) and Robinhood Chain (4663), and gets real Uniswap Trading API quotes for each. Everything is read-only: `eth_call`, `eth_getLogs` and `POST /v1/quote`, with no transactions.

```bash
cd spikes/wp-03-quotes
npm i && npm run quotes     # tokens.ts -> quotes.ts -> report.ts; takes about 2 minutes
npm run pools               # optional: re-discover the Robinhood Chain StablePair pools
```

Outputs: [`out/tokens.json`](out/tokens.json) (25 tokens) · [`out/quotes.json`](out/quotes.json) (80 quotes) · [`out/tables.md`](out/tables.md) (every quote, with route and price impact).

The quote script sets `NODE_USE_ENV_PROXY=1` so Node's `fetch` goes through the session proxy, which injects the Uniswap key. The script itself sends `x-api-key: proxy-injected`.

## 1. Token registry: how each address was verified

| Issuer / chain | Where the address came from | Onchain proof |
|---|---|---|
| Ondo on Ethereum, BNB | AAPLon on both chains: Ondo API docs example. The others: explorer/aggregator search (Ondo's official CSV is on Dropbox and `api.gm.ondo.finance` is blocked here). | `GMTokenManager.gmTokenAccepted(token) == true`, using the manager addresses from [docs.ondo.finance/addresses](https://docs.ondo.finance/addresses). This rules out the many look-alike "GOOGLon" tokens. |
| Coinbase on Base | Official `GET https://api.coinbase.com/v1/tokenized-stocks`, as [documented on docs.base.org](https://docs.base.org/specifications/b20/tokenized-stocks-on-base) | ERC-20 reads succeed. These are **B20 precompiles** (`0xb200…`), so they have no bytecode and the explorer shows no verified source. |
| Robinhood + bridged Ondo on Robinhood Chain | We found the GOOGL/GOOGLon Uniswap v4 pool, read its StablePair hook, and listed every pool using that hook ([`src/find-robinhood-pools.ts`](src/find-robinhood-pools.ts)) | The scan returns exactly 11 Robinhood↔Ondo pairs (GOOGL, AAPL, NVDA, TSLA, META, SPY, QQQ, MSTR, CRCL, GME, SPCX), which matches Ondo's announcement of "11 paired assets". Names read onchain: "Alphabet Class A • Robinhood Token" and "Alphabet Class A (Ondo Tokenized)". |
| Stablecoins | Well-known addresses | ERC-20 reads |

Key addresses (full list with `totalSupply` and sources is in `out/tokens.json`):

| Asset | Ethereum (Ondo) | BNB (Ondo) | Base (Coinbase) | Robinhood (RH token) | Robinhood (Ondo, bridged) |
|---|---|---|---|---|---|
| GOOGL | `0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc` | `0x091fc7778e6932d4009b087b191d1ee3bac5729a` | `0xb2000000000000000000002D0BA3164cc74f58B7` | `0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3` | `0xe10cc5f0cd0C90322ebEB33e7757B2c9090146DC` |
| AAPL | `0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c` | `0x390a684EF9cADE28A7AD0DFa61AB1Eb3842618c4` | `0xb200000000000000000000C2e324d24d7eEcd1fb` | `0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9` | `0x9Bf86418CaF2b7a939603d6c24219a77Bf7F9b33` |
| NVDA | `0x2D1F7226Bd1F780AF6B9A49DCC0aE00E8Df4bDEE` | `0xa9ee28c80f960b889dfbd1902055218cba016f75` | `0xb20000000000000000000078ee7ce2fE4908108C` | `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` | `0xf1b95AE4E7700b962714702EA53784Dc8492a856` |
| TSLA | `0xf6b1117ec07684D3958caD8BEb1b302bfD21103f` | `0x2494b603319d4d9f9715c9f4496d9e0364b59d93` | `0xb2000000000000000000001e800a7f5189430cD0` | `0x322F0929c4625eD5bAd873c95208D54E1c003b2d` | `0xB197F36C25BA9b66960688882A4dC595C6b04309` |
| Cash | USDC `0xA0b8…eB48` | USDC (Binance-Peg, 18 dp) `0x8AC7…580d`; pools use USDT `0x55d3…7955` | USDC `0x8335…2913` | **USDG** (Paxos, 6 dp) `0x5fc5…d168` | (same) |

Decimals: Ondo and Robinhood tokens use 18. **Coinbase B20 tokens use 8.**

## 2. Quote matrix

Fetched `2026-12-04T14:17Z`, which is a Friday at 09:17 ET, *13 minutes before the NYSE open*. Prices are therefore pre-market, and later runs will differ.

Each cell shows **implied price per token / gas USD / effective price** (`(size + gas) / tokens`). ᵡ means the API chose UniswapX (`DUTCH_V2`). UniswapX is gasless for the swapper because the filler pays gas, so we use gas = 0; `classicGasUseEstimateUSD` is kept in the JSON.

| Chain | Token (issuer) | $10 | $100 | $1,000 |
|---|---|---|---|---|
| ethereum | GOOGLon (ondo) | 291.45 / 0.172 / **296.47** | 292.23 / 0.168 / **292.72** | 290.11 / 0 / **290.11** ᵡ |
| bnb | GOOGLon (ondo) | 334.61 / 0.010 / **334.95** | 367.18 / 0.011 / **367.22** | 414.26 / 0.014 / **414.26** |
| base | GOOGLc (coinbase) | 289.25 / 0.003 / **289.35** | 289.47 / 0.003 / **289.48** | 289.89 / 0.008 / **289.90** |
| robinhood | GOOGL (robinhood) | 289.24 / 0.008 / **289.48** | 289.25 / 0.007 / **289.27** | 289.30 / 0.012 / **289.31** |
| robinhood | GOOGLon (ondo) | 289.82 / 0.013 / **290.18** | 289.83 / 0.013 / **289.87** | 289.94 / 0.014 / **289.95** |
| ethereum | AAPLon (ondo) | 352.24 / 0.163 / **357.99** | 352.34 / 0.169 / **352.94** | 351.39 / 0 / **351.39** ᵡ |
| bnb | AAPLon (ondo) | 351.14 / 0.013 / **351.58** | 356.56 / 0.025 / **356.65** | 763.64 / 0.037 / **763.66** |
| base | AAPLc (coinbase) | 349.83 / 0.002 / **349.89** | 349.86 / 0.002 / **349.87** | 350.13 / 0.009 / **350.13** |
| robinhood | AAPL (robinhood) | 349.78 / 0.007 / **350.01** | 349.79 / 0.007 / **349.82** | 349.89 / 0.012 / **349.89** |
| robinhood | AAPLon (ondo) | 350.78 / 0.013 / **351.22** | 350.80 / 0.012 / **350.84** | 350.93 / 0.014 / **350.94** |
| ethereum | NVDAon (ondo) | 141.30 / 0.166 / **143.64** | 140.77 / 0.389 / **141.32** | 140.51 / 0 / **140.51** ᵡ |
| bnb | NVDAon (ondo) | 140.64 / 0.012 / **140.81** | 140.68 / 0.015 / **140.70** | 260.57 / 0.095 / **260.59** |
| base | NVDAc (coinbase) | 140.09 / 0.004 / **140.15** | 140.22 / 0.005 / **140.22** | 140.27 / 0.009 / **140.27** |
| robinhood | NVDA (robinhood) | 140.10 / 0.007 / **140.19** | 140.10 / 0.007 / **140.11** | 140.18 / 0.012 / **140.18** |
| robinhood | NVDAon (ondo) | 140.39 / 0.013 / **140.57** | 140.40 / 0.013 / **140.42** | 140.36 / 0.016 / **140.36** |
| ethereum | TSLAon (ondo) | 419.24 / 0.164 / **426.13** | 420.48 / 0.251 / **421.54** | 419.71 / 0 / **419.71** ᵡ |
| bnb | TSLAon (ondo) | 468.10 / 0.008 / **468.46** | 675.70 / 0.008 / **675.75** | `NoRouteFoundError` |
| base | TSLAc (coinbase) | 419.51 / 0.004 / **419.67** | 420.02 / 0.008 / **420.06** | 420.25 / 0.008 / **420.26** |
| robinhood | TSLA (robinhood) | 419.58 / 0.007 / **419.88** | 419.29 / 0.008 / **419.33** | 419.59 / 0.008 / **419.59** |
| robinhood | TSLAon (ondo) | 419.41 / 0.012 / **419.91** | 419.44 / 0.012 / **419.49** | 419.74 / 0.012 / **419.74** |

**Sell quotes (~$100 of stock → cash).** The implied price per token, and the round-trip cost against the $100 buy:

| Chain | GOOGL | AAPL | NVDA | TSLA |
|---|---|---|---|---|
| ethereum | 287.11 (1.8%) | 347.74 ᵡ (1.3%) | 140.08 (0.5%) | 414.92 ᵡ (1.3%) |
| bnb | 250.48 (32%) | 342.41 (4.0%) | 139.79 (0.6%) | `NoRouteFoundError` |
| base | 288.54 (0.3%) | 348.91 (0.3%) | 139.83 (0.3%) | 418.01 (0.5%) |
| robinhood (RH token) | 288.92 (0.1%) | 349.28 (0.2%) | 139.98 (0.1%) | 418.80 (0.1%) |
| robinhood (Ondo) | 289.49 (0.1%) | 350.38 (0.1%) | 140.23 (0.1%) | 418.67 (0.2%) |

### Spreads (effective buy price)

Same asset across chains, excluding BNB (full tables are in `out/tables.md`):

| Asset | $10 | $100 | $1,000 |
|---|---|---|---|
| GOOGL | 2.46% (base cheapest, eth dearest) | 1.19% (rh cheapest, eth dearest) | 0.28% (rh, eth) |
| AAPL | 2.32% (base, eth) | 0.89% (rh, eth) | 0.43% (rh, eth) |
| NVDA | 2.49% (base, eth) | 0.86% (rh, eth) | 0.23% (rh, eth) |
| TSLA | 1.54% (base, eth) | 0.53% (rh, eth) | 0.16% (rh, base) |

With BNB included, the "spread" reaches 27–118% at $100–$1,000. That reflects BNB's thin pools, not an opportunity we can capture: the sell side there is just as bad.

**Between issuers, same chain (Robinhood Chain, $100 buy):** the Ondo token costs **0.20–0.29% more** than Robinhood's own token for GOOGL, AAPL and NVDA, about 0.04% more for TSLA, because every Ondo buy routes `USDG → RH token → Ondo token` through the StablePair pool. **Across issuers and chains at $100:** Robinhood RH tokens < Coinbase on Base (+0.01–0.17%) < Ondo on Robinhood (+0.04–0.29%) < Ondo on Ethereum (+0.53–1.19%).

## 3. Which chains are viable for v1

| Chain | Trading API supported? | Verdict |
|---|---|---|
| **Robinhood Chain (4663)** | **Yes.** `CLASSIC` routes on v3 and v4 | **Best venue.** It has the tightest prices (round trip 0.1–0.2%) and gas of about $0.01. Cash is **USDG, not USDC.** We found no Circle USDC there, so the vault needs USDG on this chain. That also needs a USDC↔USDG rail (open question). |
| **Base (8453)** | **Yes.** `CLASSIC`, mostly hooked v4 pools (dynamic fee) | **Viable.** Prices are close to Robinhood's (round trip about 0.3%), gas is under $0.01, and the chain uses native USDC with CCTP. |
| **Ethereum (1)** | **Yes.** `CLASSIC` for small orders, **UniswapX `DUTCH_V2` at $1,000** | **Viable at ≥ $1,000** through UniswapX. Below that, the 0.3–1% fee-tier pools plus about $0.17 gas make it the dearest venue: $10 orders pay about 1.7% in gas alone. |
| **BNB Chain (56)** | **Yes**, the API quotes it | **Not viable on Uniswap.** GOOGLon and TSLAon show 10–38% price impact even at $10–$100, and every token shows 27–55% at $1,000 (where routed). TSLAon has no route at $1,000 or for the sell, and routes hop through unrelated tokens (`Cake>FaFa>GOOGLon`, `BTCB>¥元¥>AAPLon`). The real Ondo liquidity on BNB appears to be on PancakeSwap (USDT pairs), which the Trading API doesn't route to. Drop BNB as a buy venue for v1, or keep it as a quote-only data point. |

Both open questions in the brief resolve to **yes: the Trading API supports chain 56 and chain 4663**.

## 4. Surprises / notes for the build

- **On Robinhood Chain, Ondo is a derivative of Robinhood's liquidity.** Each Ondo token sits only in a StablePair pool with its RH counterpart, so buying an Ondo token always takes the extra hop through the RH token. For "cheapest GOOGL", the agent will nearly always pick the RH token, and Ondo-vs-RH is a choice between issuers rather than an arbitrage leg.
- **Robinhood Chain's cash is USDG.** The router also hops through `SPY` and `WETH` (e.g. `USDG>SPY>TSLA`), so SPY is effectively the hub asset there.
- **Base:** Uniswap depth was fine at these sizes (round trip about 0.3%, flat from $10 to $1,000), so an Aerodrome adapter isn't needed for v1. We did not measure Aerodrome. Most pools are v4 with hooks (`fee = 8388608`, the dynamic-fee flag).
- **Ignore `priceImpact` for hooked v4 pools.** The API reports nonsense such as `-100`, `-72.89` and `90.87` on Base and BNB. Compare the implied price against a reference (an oracle, or `nav_price` from the Coinbase API) instead.
- **Per-token price ≠ per-share price.** Coinbase B20 tokens have a multiplier (GOOGLc 1.000377, AAPLc 1.000500, NVDAc 1.000538), and Ondo has a `SyntheticSharesOracle`. The differences are 0.04–0.05% today, which is small but larger than some cross-venue spreads. The ranking engine (WP-13) should normalize to per-share.
- **The BNB "USDC" is Binance-Peg (18 decimals)**, and the routes swap it to USDT first.
- **Look-alike tokens are everywhere.** There are many fake "GOOGLon" contracts on Ethereum and hundreds of GOOGL meme tokens on Robinhood Chain. Config must come only from the verified list, never from a symbol lookup.
- Ethereum gas was cheap during this run (~$0.17 per swap), so its $10–$100 cost will be worse when gas spikes.
