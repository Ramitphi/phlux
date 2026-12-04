# Chain Coverage: where Phlux can find prices and arbitrage

> Research snapshot: 2026-12-04. Items marked **⚠️ verify** must be confirmed in the Day-1 feasibility spike before we build on them.

## 1. The landscape (tokenized US stocks, mainnet)

| Issuer | Chains (native) | Where the liquidity is | Notes |
|---|---|---|---|
| **Ondo Global Markets** ("Ondo Stocks", tickers like `GOOGLon`, `AAPLon`) | Ethereum, BNB Chain, Solana | **Uniswap + UniswapX API on Ethereum and BNB Chain** (430+ stocks/ETFs, June 2026); Jupiter on Solana | The **same asset on 2 EVM chains, both reachable via one API**: ideal for v1. Transfer restrictions for some jurisdictions; not for US persons. ⚠️ verify contracts can hold them. |
| **Robinhood Stock Tokens** + **Ondo (bridged)** on **Robinhood Chain** (Arbitrum-based L2, mainnet since Jul 2026) | Robinhood Chain | **Uniswap (~99% of stock-token DEX liquidity there)**; v2/v3/v4 + UniswapX live | Since Oct 27, 2026: 15 Ondo stocks bridged from Ethereum/BNB, paired against Robinhood's own stock tokens in Uniswap v4 StablePair pools. Gives a **third chain for the same Ondo asset** and a **cross-issuer** comparison (Ondo vs. Robinhood token of the same stock). Not for US persons. ⚠️ verify Uniswap Trading API supports this chain, and the USDC route. |
| **Coinbase stock tokens** (B20 standard; e.g. `GOOGLc`, `AAPLc`, `NVDAc`, `METAc`) | **Base** (native, since Aug 2026) | Mostly **Aerodrome** (~85% of DEX volume reportedly); Uniswap smaller | Backed 1:1 by shares at Alpaca; non-US eligible users only. **Chainlink Data Feeds price them continuously**, which gives a natural oracle reference. Aave accepts them as collateral. Base has native USDC + CCTP, so cash rebalancing is cheap. ⚠️ verify B20 transfer restrictions (can a contract hold them?) and Uniswap API quote quality vs. Aerodrome. |
| **Dinari dShares** | Arbitrum, Base, others | Partner apps; DEX depth unclear | 700+ stocks; the only major issuer serving eligible US investors. Likely permissioned. ⚠️ probably skip. |
| **xStocks** (Backed / Kraken, tickers like `GOOGLx`, `AAPLx`) | Ethereum, Solana, Arbitrum, Optimism, BNB, Mantle, Ink, HyperEVM, Monad, X Layer, TON, Tron | Mostly **Solana** (Raydium/Jupiter); thin elsewhere | Widest chain list, but EVM liquidity is unproven. No Uniswap pools found. ⚠️ verify per-chain pools. |
| **Swarm** | Hedera (also Plasma) | **Redemption pool** (instant sell for USDC), not an AMM | Apple, Tesla, MicroStrategy etc. Could be the Hedera venue. ⚠️ verify buy side and contract interface. |
| HashPack × SODAX | Hedera | SODAX-provided liquidity | Robinhood-issued stock tokens surfaced in HashPack (Sept 2026). ⚠️ unclear whether native HTS assets or routed positions. |
| Binance bStocks | BNB Chain | PancakeSwap | Different token family from Ondo/xStocks; useful as a cross-issuer comparison later. |

## 2. Cash rails (for rebalancing USDC between chains)

| Route | Works for | Caveat |
|---|---|---|
| **Circle CCTP v2** (burn/mint native USDC, fast transfer) | Ethereum, Arbitrum, Base, Optimism, Solana, Ink, Unichain, … | **Does not move USDC on BNB Chain** (USDC there is Binance-bridged, not native). Hedera support not confirmed. |
| **Bridge aggregator (LI.FI / Across / Stargate)** | Ethereum ↔ BNB, most EVM pairs | Fees and latency vary; LI.FI also already routes Ondo stocks. One API covers every pair. |
| **Hedera** | HashPort / native USDC on Hedera | ⚠️ verify a programmatic route for small amounts. |

**Key design point:** trades never wait for a bridge. The vault keeps USDC on every chain; bridging happens only in the background cash-rebalancing loop. A slow or costly bridge only affects how often we rebalance, never execution price.

## 3. What "arbitrage" means for Phlux

Phlux runs three kinds of opportunity, from simplest to most advanced:

1. **Best execution (core).** The user wants to buy X. Quote X on every chain and pick the lowest *effective* price:
   `effective = quote price + slippage + gas_usd / size` (+ amortised cash-rebalance cost if that chain's cash is low).
2. **Position relocation (portfolio arbitrage).** The user already holds X on chain A. If X on A trades rich vs. chain B by more than (fees + gas + buffer):
   *sell on A* **and** *buy on B* at the same time, using cash already on B. Exposure is unchanged, the spread is captured, and no stock token is bridged.
3. **Premium/discount timing.** Compare each chain's price with the live reference price (oracle). Off-hours gaps tend to close at the NYSE open, so the agent can delay a buy on a rich chain or prefer a discounted one. This is where the LLM's judgment adds value over a fixed router.

### Same stock, different issuers
On Base, "Google" is Coinbase's `GOOGLc`; on Ethereum/BNB it's Ondo's `GOOGLon`; on Robinhood Chain it's both Ondo and Robinhood tokens. They track the same share but are **different tokens with different issuer and redemption risk**. Phlux therefore models an **asset = underlying stock** with a list of **issuer tokens per chain**. The user chooses which issuers they accept (default: all), and the agent compares across all accepted tokens. Cross-issuer gaps (e.g. GOOGLc on Base vs GOOGLon on BNB) are part of the opportunity set.

## 4. Coverage (decided 2026-12-04)

### Trading venues: where the user's vault holds cash + stock
| Chain | Issuer tokens | Venue | Cash rail | Notes |
|---|---|---|---|---|
| **Ethereum** | Ondo (`…on`) | Uniswap Trading API / UniswapX | CCTP | High gas, so best for larger orders |
| **BNB Chain** | Ondo (`…on`) | Uniswap Trading API | LI.FI (no CCTP for BNB USDC) | Same token as Ethereum, cheap gas |
| **Base** | Coinbase (`…c`) | Uniswap Trading API; Aerodrome adapter if Uniswap depth is poor | CCTP | Chainlink equity feeds = reference price |
| **Robinhood Chain** | Ondo (bridged) + Robinhood stock tokens | Uniswap (v4 StablePair pools) | ⚠️ verify | Cross-issuer swaps on a single chain |
| **Hedera** | SODAX-issued Hedera tokens backed 1:1 by Robinhood stock tokens (47 stocks) | **SODAX** intent swap (`@sodax/sdk` / `api.sodax.com/v1/swaps`), paid in Hedera USDC/HBAR | HashPort / ⚠️ verify | Solver prices off Robinhood's quote API. Held in the agent's Hedera account (not a vault contract), so custody is weaker; documented. ⚠️ verify GOOGL in `/tokens`, test swap, token association |

**Uniswap remains the execution layer for 4 of 5 venues.** SODAX adds Hedera as the 5th, and the agent compares all five per order.

Build order: Ethereum + BNB first (same token, simplest), then Base, then Robinhood Chain. A chain that fails its Day-1 check is dropped, not hacked around.

### Hedera: the agent's home (control plane) + SODAX venue
Research result (2026-12-04): **Hedera has no AMM pool liquidity for tokenized stocks**, but **SODAX** offers intent-based purchases (see the trading-venue table above).
- **Swarm** (AAPL, TSLA, MSTR…): a *redemption pool* that sells to USDC instantly, with liquidity from traditional markets. Buying goes through Swarm issuance; contract-triggered buy/sell was "being built" as of 2025 and is unconfirmed.
- **HashPack × SODAX** (live ~Oct 2026): the original Robinhood stock tokens are held by a SODAX contract on Robinhood Chain; on a swap, SODAX **issues a matching token on Hedera** (1:1), paid in Hedera USDC/HBAR, with no Hedera LP needed. The solver prices off Robinhood's quote API (47 stocks). Programmatic access via `@sodax/sdk` (Hedera listed as a supported chain) or the HTTP Swaps API. Since Nov 19, the SODAX Money Market accepts 11 of these stocks.

So Hedera is the **agent's home**:
- agent account (identity, fee payer) and optional ERC-8004 / HCS-14 registration;
- **HCS topic per agent** = the immutable decision log;
- **Schedule Service** for recurring rebalance/relocation checks;
- **Stock purchases via SODAX** = the primary DeFi action on Hedera (Smartest DeFi bounty), if the WP-05 spike passes;
- **fallback DeFi action:** the agent manages its own operating treasury, swapping HBAR ↔ USDC on SaucerSwap to keep its HCS fee balance topped up within limits.

### Read-only price reference
| Chain | Why |
|---|---|
| **Solana** (Ondo + xStocks via Jupiter quote API) | Deepest tokenized-stock liquidity, so the best "fair price" signal; not executable in v1 |

### Not in scope
Mantle, Arbitrum, Optimism, Ink (thin or unproven liquidity), Dinari (permissioned), Tachi.

## 5. Day-1 feasibility checks

- [ ] Pick 2 stocks (e.g. GOOGL, AAPL) and get the Ondo token addresses on Ethereum and BNB from Ondo's official docs.
- [ ] Uniswap Trading API: get a USDC → GOOGLon quote on **both** chains for $10 / $100 / $1,000 and record the spreads.
- [ ] Send a tiny amount of GOOGLon to a freshly deployed contract on BNB. Does it arrive (allowlist check)?
- [ ] Reference price source: confirm a live equity feed (Pyth or Chainlink) for GOOGL/AAPL, and its off-hours behaviour.
- [x] Hedera stock liquidity: none tradable via AMM (see §4). Hedera = agent home.
- [ ] Hedera/SODAX: is GOOGL in `GET /tokens` for Hedera? A $5–10 test swap (fill time, fee, token association, where the solver sources liquidity).
- [ ] Hedera fallback: SaucerSwap HBAR↔USDC route for the agent's treasury action.
- [ ] Base: GOOGLc address; can a fresh contract receive it (B20 rules)? Uniswap Trading API quote vs. Aerodrome for $10/$100; Chainlink feed address for GOOGL.
- [ ] Robinhood Chain: does the Uniswap Trading API quote there? Which Ondo tickers are bridged, and how deep are the pools?
- [ ] Bridge: a LI.FI quote for USDC Ethereum ↔ BNB at $50 (fee and time).
- [ ] ENS: is `phlux.eth` available, and what does it cost? Otherwise choose a name or use Sepolia.

## Sources
- xStocks docs: https://docs.xstocks.fi/docs
- Zerion xStocks guide: https://zerion.io/blog/xstocks-guide/
- Ondo on Uniswap (Ethereum + BNB): https://www.kucoin.com/news/flash/ondo-integrates-with-uniswap-enables-trading-of-430-tokenized-stocks-and-etfs · https://crypto-economy.com/?p=321253
- Ondo Global Markets docs: https://docs.ondo.finance/ondo-global-markets/overview
- Ondo on Solana: https://solana.com/news/ondo-global-markets-tokenized-stocks-etfs-solana
- Swarm on Hedera: https://thedefiant.io/news/defi/swarm-launches-defi-compatible-tokenized-stocks-on-hedera · https://hedera.com/case-study/swarm/
- Swarm mechanics: https://hedera.foundation/blog/swarm-enables-compliant-stocks-on-hedera
- HashPack × SODAX live: https://genfinity.io/2026/10/08/hashpack-stock-trading-live-sodax/ · https://dailycoin.com/hashpack-adds-hbar-tokenized-stock-without-lp-reliance/ · https://docs.sodax.com/developers/packages/sdk
- SODAX mechanics on Hedera: https://genfinity.io/2026/11/05/tokenized-stocks-hedera-hashpack-sodax-interview/ · https://github.com/gosodax/sodax-sdks/pull/571
- SODAX developer docs: https://docs.sodax.com/developers/sdks/sodax-sdk/swaps-solver · https://docs.sodax.com/developers/http-api/swaps
- HashPack × SODAX: https://genfinity.io/2026/09/14/hashpack-tokenized-stocks-hedera-sodax-robinhood/
- Robinhood Chain mainnet: https://www.theblock.co/post/406918/ · https://blog.uniswap.org/robinhood-chain-is-live
- Ondo on Robinhood Chain (Uniswap pools): https://cryptobriefing.com/ondo-brings-15-tokenized-stocks-to-robinhood-chain-with-uniswap-liquidity-pools/
- xStocks on Mantle / volumes: https://www.fow.com/insights/bybit-mantle-partner-to-boost-onchain-liquidity-of-tokenised-assets · https://solanacompass.com/news/solana-tokenized-stock-dex-volume-hits-58b-in-q2-as-xstocks-commands-58-of-defi-deposits
- Coinbase stock tokens on Base: https://www.theblock.co/post/404978/coinbase-launching-tokenized-stocks-backed-11-holders-receive-dividends · https://cointelegraph.com/news/coinbase-taps-chainlink-for-tokenized-stock-data-on-base · https://www.marketsmedia.com/tokenized-stocks-issued-by-coinbaseare-now-live-natively-on-base/
- Issuer landscape / Base liquidity: https://eco.com/support/en/articles/15254023-best-tokenized-stock-platforms-2026-fees-us-access-and-backing-compared · https://castlelabs.io/research/tokenized-stocks
- Circle CCTP supported chains: https://developers.circle.com/cctp/concepts/supported-chains-and-domains
