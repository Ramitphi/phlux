# Spike WP-06: reference prices, cash-rail costs, ENS name

Read-only spike. No transactions were signed or sent. Data was captured **Fri 2026-12-04, ~14:08 UTC (09:08 ET, US pre-market)**. Raw results are in `out/*.json`.

## Reproduce

```bash
cd spikes/wp-06-data
pnpm install
pnpm feeds   # Chainlink feeds on Base + Ethereum   -> out/feeds.json
pnpm pyth    # Pyth price IDs (+ prices if PYTH_API_KEY is set) -> out/pyth.json
pnpm lifi    # LI.FI chains + USDC quotes ($50 / $500) -> out/lifi.json
pnpm ens     # ENS availability, price, subname cost -> out/ens.json
```

RPCs: `ethereum-rpc.publicnode.com`, `base-rpc.publicnode.com`. Feed addresses are discovered at runtime from Chainlink's reference-data-directory, the JSON behind [docs.chain.link price feed addresses](https://docs.chain.link/data-feeds/price-feeds/addresses).

## 1. Chainlink equity feeds

All of these feeds have 8 decimals, a 0.5% deviation threshold and an 86400 s heartbeat.

| Chain | Feed | Proxy | Price | Updated (UTC) | Staleness | Hours |
|---|---|---|---|---|---|---|
| Base | Coinbase GOOGL | `0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2` | 289.789 | 14:07:16 | 29 s | 24/5 |
| Base | Coinbase GOOGL (24/7) | `0xdD9b9EC942477AA672a15adF91AC5089BD86cD85` | 289.033 | 13:59:51 | 474 s | 24/7 |
| Base | Coinbase AAPL | `0x787f13dEa48Db0897CbCDD985de77809D837F988` | 348.116 | 09:03:52 | 18 233 s | 24/5 |
| Base | Coinbase NVDA | `0x04689a41629776563E6822F76f2e57D148d28513` | 141.166 | 14:05:00 | 165 s | 24/5 |
| Base | Coinbase NVDA (24/7) | `0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944` | 140.926 | 14:06:58 | 47 s | 24/7 |
| Base | Coinbase TSLA | `0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4` | 418.815 | 13:27:46 | 2 399 s | 24/5 |
| Base | Coinbase TSLA (24/7) | `0xa5Ccd0315346b9A8A1D0AFEcD7Cc4e820e405e96` | 418.816 | 13:27:55 | 2 391 s | 24/7 |
| Ethereum | GOOGL-USD (24/5) | `0x4720bcC6f940d709D7e2F510936e611Db07C240E` | 288.855 | 13:59:59 | 467 s | 24/5 |
| Ethereum | NVDA-USD (24/5) | `0x2c47b8CD75C818969b398911b70C633e280552d4` | 141.375 | 14:05:35 | 131 s | 24/5 |
| Ethereum | TSLA-USD (24/5) | `0xB204328559E17F84eE7A285036AA0d47124F85D5` | 419.995 | 14:04:47 | 179 s | 24/5 |
| Ethereum | TSLAon / USD (Ondo API) | `0x737401E0D1299D8A85b653Fd52823501f4FE0be0` | 419.548 | 14:04:35 | 191 s | 24/5 |
| Ethereum | TSLAon-USD (Calculated) | `0x89904B6fcF8dAD1e5DA47dFdF69fC38Ad6be0bd5` | 419.995 | 14:04:47 | 179 s | 24/5 |

**Gaps:** there is **no AAPL feed on Ethereum**, and only TSLA has an Ondo-token (`…on`) feed there.

**What the feeds mean** ([Tokenized Equity Feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds), [24/7 feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds/24-7))
- The Base "Coinbase X" feeds are `primaryTokenizedPrice`: the token's value, which is the underlying price × the issuer's multiplier (dividends, corporate actions). The Ethereum `X-USD (24/5)` feeds are the **underlying stock** price (`RefPrice`). The two can differ: GOOGL was 289.79 on Base vs 288.86 on Ethereum (+0.32%).
- The 24/5 sessions (ET) are pre-market 04:00–09:30, regular 09:30–16:00, post-market 16:00–20:00, and overnight 20:00–04:00. The overnight price is an EMA, so it lags.
- **Weekends and holidays (Fri 20:00 to Sun 20:00 ET):** the 24/5 feeds **stop publishing entirely, including heartbeats**. `updatedAt` then just gets older, and that is expected rather than an outage. The 24/7 feeds keep updating from a smoothed perpetual-futures composite.
- Feeds update on a 0.5% deviation or the 24 h heartbeat. A large staleness value on a quiet weekday is therefore normal: Base AAPL had not updated since 04:03 ET, right after pre-market opened.
- **Market status:** Data Feeds have **no onchain market-status or session flag**, and the 24/7 docs say so explicitly. Holidays and halts are not flagged either. The flag only exists in Chainlink **Data Streams** (report schema v11, `marketStatus`: 0 unknown, 1 pre, 2 regular, 3 post, 4 overnight, 5 closed), which needs a Streams subscription.
- Overnight data can contain atypical values, even `0`. Chainlink advises bounds and continuity checks on every read.
- Heads-up: from **Sun Dec 6, 2026**, US exchanges trade Sun 21:00 to Fri 20:00 ET, with an 8–9 pm pause Mon–Thu. Chainlink's session definitions are unchanged. Demo day is affected.

## 2. Pyth (backup)

| Ticker | Regular-session ID (`Equity.US.X/USD`) | 24/7 ID (`Equity.Index.X/USD`) |
|---|---|---|
| GOOGL | `0x5a48c03e9b9cb337801073ed9d166817473697efff0d138874e0f6a33d6d5aa6` | `0xad519718d387de4f0d7d29ea16a3730ce42e49c59fef6fba6fc9bac477645f6f` |
| AAPL | `0x49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688` | `0xaaba35e6f33fb973bb2201d48a79ae24795affa6ba8bd50a93dcaf7da0030f36` |
| NVDA | `0xb1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593` | `0xa470c4ac46f44b547b2cba52338f311fb642b79375ce5f0cfd5cb5b99227b852` |
| TSLA | `0x16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1` | `0xe6da44bff5b8b06897a3739dd331b440d6662595bb862e37046892c568ae3fc0` |

- **Prices were not fetched.** `/v2/updates/price/latest` returns **401 for every feed (BTC too)**: since the Pyth Core upgrade on 2026-08-26, [Hermes requires an API key](https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes) sent as `Authorization: Bearer`. The script picks up `PYTH_API_KEY` automatically once one is set.
- **Session signal:** the only one is the feed's `schedule` attribute (`America/New_York;0930-1600 ×5,C,C;` plus a holiday list). With it we can compute "regular hours open?" offchain, including holidays, which Chainlink lacks. There is no explicit open/closed field.

## 3. LI.FI cash rails (USDC, quote-only)

LI.FI lists 69 chains. **Robinhood Chain (4663) is supported; Hedera (295) is not.**

| Route | Size | Tool | Fees (USD) | Gas (USD) | ETA | Min received |
|---|---|---|---|---|---|---|
| Ethereum → BNB | $50 | across | 0.133 | 0.190 | 2 s | 49.867 |
| Ethereum → BNB | $500 | across | 1.305 | 0.190 | 2 s | 498.697 |
| BNB → Base | $50 | across | 0.133 | 0.005 | 1 s | 49.867 |
| BNB → Base | $500 | across | 1.307 | 0.005 | 1 s | 498.695 |
| Base USDC → Robinhood **USDC** | both | — | — | — | — | ❌ `Could not find token 'USDC' on chain '4663'` |
| Base USDC → Robinhood **USDG** | $50 | lifiIntents | 0.125 | 0.003 | 4 s | 49.860 |
| Base USDC → Robinhood **USDG** | $500 | lifiIntents | 1.252 | 0.003 | 4 s | 498.700 |
| Base → Ethereum | $50 | polymer (CCTP) | 0.137 | 0.003 | 10 s | 49.864 |
| Base → Ethereum | $500 | polymer (CCTP) | 1.366 | 0.003 | 10 s | 498.635 |

- Almost all of the fee is **LI.FI's 0.25% fixed fee**. The bridge fees themselves are ≈0.01% (Across relayer $0.005–0.05; CCTP $0.0065–0.065).
- Robinhood Chain's main stablecoin on LI.FI is **USDG** (`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`). There is no USDC.

## 4. ENS

ENSv2 is live on mainnet, and **new `.eth` registrations go through the ENSv2 `ETHRegistrar`** (`0xd6d8369e…cc81`, paid in USDC). The v1 controller is legacy. Both were queried.

| Name | Available | 1-year price (ENSv2) | Notes |
|---|---|---|---|
| `phlux.eth` | ❌ | — | Registered. Expires 2027-01-16 and resolves to an address, so it is in active use |
| `phluxagent.eth` | ✅ | **$8.00 USDC** | no premium |
| `phlux-agents.eth` | ✅ | $8.00 USDC | |
| `phluxai.eth` | ✅ | $8.00 USDC | |

**Per-agent subname cost** (6 text records per agent; gas at capture time was 0.44 gwei on L1 and 0.006 gwei on Base, with ETH at $1585)

| Option | Per agent | One-time | Notes |
|---|---|---|---|
| L1 NameWrapper `setSubnodeRecord` + resolver multicall | ~$0.41 (~585k gas) | — | Real subname token. The cost scales with L1 gas: ~$9 at 10 gwei |
| L1 ENSv2 wildcard resolver ([subnames](https://docs.ens.domains/ensv2/subnames)), records only | ~$0.31 | — | No token minted. Records sit under the parent's resolver |
| **Durin on Base** (L2 registry + CCIP-read L1Resolver `0x8A968aB9eb8C084FBC44c531058Fc9ef945c3D61`) | **<$0.01** | ~$0.07 L1 (setResolver + `setL2Registry`) | [namestonehq/durin](https://github.com/namestonehq/durin) supports Base. ERC-721 subnames on L2. Marked "experimental" |
| Offchain gateway (NameStone-style, signed CCIP-read) | $0 | resolver change | Needs a hosted gateway and is trusted, not onchain |

Gas units are medians of real mainnet transactions (NameWrapper `setSubnodeRecord` 140,972; PublicResolverV2 `setText` 93,526). These are estimates, not simulations.

**Records to set per agent** (all four ENSIPs are still **Draft**)

| ENSIP | Key | Value |
|---|---|---|
| 26 | `agent-context` | Free text / Markdown / JSON: what the agent does, the assets it trades, its policy summary |
| 26 | `agent-endpoint[web]`, `agent-endpoint[mcp]`, `agent-endpoint[a2a]` | URLs |
| 28 | `accounts[<chainId>]` | `abi.encode(address…)`: the vault address on 1, 56, 8453, 4663 |
| 28 | `accounts[<chainId>][<account>]` | `abi.encode(uint256 expiresAt, bytes sig)`: EIP-712 `Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)`, domain "ENS Name Owned Accounts" v1, signed by the owner |
| 31 | `payment-preference` | Concatenated ERC-7930 addresses, e.g. USDC on Base, then USDC on Ethereum (earlier = preferred) |
| 25 | `agent-registration[<ERC-7930 registry>][<agentId>]` | `"1"`, set only if we register in ERC-8004 (stretch) |
| 5 / 9 / 11 | `url`, `description`, `avatar`; `addr(node, 0x80000000\|chainId)` | Base = `2147492101`, BNB = `2147483704`; ENSIP-11 coin types for the vault address |
| custom | `agent.hcs.topic`, `agent.owner` | HCS topic ID `0.0.x`, owner EOA (ARCHITECTURE §2.4) |

ENSIP-28 and ENSIP-31 values are ENSIP-24 *data* records, which are binary. Check that the chosen resolver (Durin's L2Registry) supports `data(node,key)` before relying on them. If it doesn't, mirror them as text records.

## Recommendations

**Primary oracle per asset**

| Asset | Base (Coinbase token) | Ethereum / BNB / Robinhood (Ondo / Robinhood tokens) |
|---|---|---|
| GOOGL | Chainlink `Coinbase GOOGL` (24/5); use the 24/7 feed on weekends | Chainlink `GOOGL-USD (24/5)` mainnet (underlying) |
| NVDA | Chainlink `Coinbase NVDA` (24/5); 24/7 on weekends | Chainlink `NVDA-USD (24/5)` mainnet |
| TSLA | Chainlink `Coinbase TSLA` (24/5); 24/7 on weekends | Chainlink `TSLAon-USD (Calculated)` for Ondo, otherwise `TSLA-USD (24/5)` |
| AAPL | Chainlink `Coinbase AAPL` (24/5, no 24/7) | **No Chainlink feed on Ethereum**: use the Base `Coinbase AAPL` value as the reference (read cross-chain), and Pyth `Equity.US.AAPL/USD` once a key exists |

- `P_ref` for the ranker (ARCHITECTURE §3) should be **one underlying price per stock**, not a per-issuer price. Use the Ethereum `X-USD (24/5)` feed where it exists. Read all feeds offchain from the agent, since no contract consumes them.
- Session logic: derive the session from the ET clock using the Chainlink session table plus the Pyth `schedule` holiday list. During `closed`, treat 24/5 staleness as expected and mark premiums as "off-hours, low confidence" for the LLM.
- Validation: reject `answer <= 0` and staleness above 2 × the heartbeat on weekdays; flag jumps of more than 5% against the previous read.

**Rebalancing route per pair**: use LI.FI everywhere except where native CCTP is cheaper.

| Pair | Route | Cost on $500 |
|---|---|---|
| Ethereum ↔ BNB | LI.FI → Across | ~$1.50 (0.30%) |
| BNB ↔ Base | LI.FI → Across | ~$1.31 |
| Base ↔ Ethereum | **Circle CCTP v2 directly** (LI.FI routes it via Polymer/CCTP at 0.27%; direct ≈ $0.07 + gas) | ~$0.07–1.37 |
| Base → Robinhood | LI.FI intents, USDC → **USDG**: the Robinhood vault must hold USDG, not USDC | ~$1.25 |
| Hedera | not on LI.FI; WP-05 decides | — |

The LI.FI fee is proportional (0.25%) and gas is the only fixed part. That gas only matters when moving out of Ethereum: $50 Ethereum→BNB costs 0.65%, while $500 costs 0.30%. To cut costs further, call Across directly instead of through LI.FI, which removes the 0.25% fee.

**ENS plan**: register **`phluxagent.eth`** on mainnet ($8 USDC/yr via ENSv2) and issue per-agent subnames with **Durin on Base** (<$0.01 per agent, resolvable from mainnet via CCIP-read; one-time L1 resolver switch ≈ $0.07). Fallback: L1 NameWrapper subnames at ≈$0.41/agent at today's gas, which is fine for a demo with a few agents. Total for the hackathon: under **$10**.

⚠️ **Verify before WP-20:** Durin's L1Resolver `setL2Registry` checks who owns the parent name. It was built for ENSv1 (registry/NameWrapper), and a name newly registered through the ENSv2 registrar may not pass that check. Test it on Sepolia first. If it fails, use the ENSv2 wildcard-resolver option (~$0.31/agent) instead.
