# WP-05 spike: can the Phlux agent buy stocks on Hedera via SODAX?

Read-only spike. **No transactions were signed or broadcast.** Data was captured on 2026-12-04 ~14:10 UTC (before the NYSE open) and saved in `out/`.

## Verdict: SODAX is viable for v1, with conditions

SODAX quotes Hedera USDC → GOOGL-on-Hedera live and without auth. The costs are reasonable from about $20 up. The intent flow is documented, and our call sequence type-checks against `@sodax/sdk` 2.4.0. **Nothing has been executed end to end yet.** Before WP-12 builds on this, the builder needs to approve a $5–10 test swap and confirm that offering these stock tokens is eligible for us (see Conditions 6 and 7).

### Conditions / exact requirements
1. **Account type:** the buying account must be a Hedera account with an **ECDSA (secp256k1) key** that signs EVM transactions through the JSON-RPC relay. ED25519 accounts cannot create intents. This means the stock sits in the **agent's EOA**, not in a vault contract (custody is weaker; this is already noted in CHAINS.md §4).
2. **Token association:** the receiving account must be **explicitly associated** with each stock token **before** the swap. An auto-association slot is *not* enough: the delivery gas cannot pay for it, so the delivery fails. Use `sodax.spoke.hedera.requestAssociation` (HIP-719 `associate()`), one transaction per token, paid in HBAR. The HTTP API does not associate for you.
3. **Approval:** paying in USDC (HTS) needs an ERC-20 allowance for the SODAX asset manager. Paying in HBAR needs none.
4. **Funds:** USDC (`0.0.456858`) or HBAR for the order, plus HBAR for network fees (association, approve, intent tx).
5. **Size and route:** the minimum is about **$2** (`Input amount too low`, code -23, at $1). **USDC → stock has a fixed cost of ~$0.53** (5.5% at $10, 0.53% at $100). **HBAR → stock does not** (0.42% at $10). The ranking engine must model `fixed + bps`, and the agent should pay in HBAR for small orders.
6. **Compliance (builder decision):** Robinhood stock tokens may not be offered to US persons or in restricted jurisdictions. SODAX API Terms §6.3/§6.5 make the integrator responsible for eligibility checks and issuer notices ([FAQ](https://docs.sodax.com/developers/how-to/robinhood-stocks-faq)).
7. **Still unverified:** real fill latency and settlement, because we made no test swap. The SDK's offline estimate is **~35 s** for a non-SODA asset (`SPEED_TIER_SECONDS.default`), and you poll `getStatus` about every 3 s.

## 1. SODAX tokens on Hedera (`out/tokens.json`)
`GET https://api.sodax.com/v1/swaps/tokens/hedera` returns **63 tokens: 47 stocks/ETFs** (`isRwa: true`) plus HBAR, USDC, bnUSD, SODA and bridged majors. GOOGL, AAPL, NVDA and TSLA are all present.

| Symbol | Hedera token ID | EVM address | Dec | Total supply | Robinhood Chain (4663) token |
|---|---|---|---|---|---|
| GOOGL | 0.0.10880462 | `0x…0a605ce` | 8 | 141 | `0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3` (18 dec) |
| AAPL | 0.0.10840033 | `0x…0a567e1` | 8 | 154 | `0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9` |
| NVDA | 0.0.10839711 | `0x…0a5669f` | 8 | 222 | `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` |
| TSLA | 0.0.10840034 | `0x…0a567e2` | 8 | 138 | `0x322F0929c4625eD5bAd873c95208D54E1c003b2d` |
| USDC | 0.0.456858 | `0x…006f89a` | 6 | — | — |

Mirror node cross-check (`/api/v1/tokens/{id}`) for **all 47 stocks**: `FUNGIBLE_COMMON`, decimals match SODAX, **no KYC key, no freeze key, no wipe/pause key, no custom fees**. Each has an **admin key and a supply key (held by SODAX)**, `INFINITE` supply, and treasury `0.0.10495816`. Most of the supply is pre-minted and held by the SODAX SpokeAssetManager `0.0.10495847` (e.g. 140.85 of 141 GOOGL), so very little is in users' hands today. **USDC has a freeze key** (Circle), which is normal.

## 2. Quotes (`out/quotes-googl.json`)
`POST /v1/swaps/quote` (`exact_input`) needs no signing and no API key and responds in 150–900 ms. The reference price is the SODAX solver oracle (`GET /v1/intent/oracle`), GOOGL = **$289.73**. Per the SODAX docs this is the Robinhood Chain Chainlink feed or Robinhood's price API, so **it is not an independent reference**. One public cross-check: GOOGL closed at $299.98 on Dec 1 ([journalarta](https://journalarta.com/en/2026/12/01/alphabet-stock-gains-to-297-68-but-remains-26-below-its-yearly-peak/), low-confidence source). That gap is plausibly two days of price movement and is unconfirmed. WP-06 (Chainlink) should provide the independent reference.

| Route | In | Out | Implied $/share | Cost vs oracle |
|---|---|---|---|---|
| Hedera USDC → Hedera GOOGL | $1 | rejected: *Input amount too low* | — | — |
| Hedera USDC → Hedera GOOGL | $2 | 0.00508924 | 392.99 | 35.6% ($0.53) |
| Hedera USDC → Hedera GOOGL | **$10** | 0.03270031 | 305.81 | **5.55% ($0.53)** |
| Hedera USDC → Hedera GOOGL | **$100** | 0.343314 | 291.28 | **0.53% ($0.53)** |
| Hedera USDC → Hedera GOOGL | $1000 | 3.44835297 | 289.99 | 0.09% ($0.90) |
| Hedera GOOGL → Hedera USDC (sell) | **$10** | 9.950733 USDC | 288.30 | **0.49%** |
| Hedera GOOGL → Hedera USDC (sell) | $100 | 99.733247 USDC | 288.96 | 0.27% |
| Hedera HBAR → Hedera GOOGL | $10 | 0.0343715 | 290.94 | 0.42% |
| Hedera HBAR → Hedera GOOGL | $100 | 0.34488105 | 289.96 | 0.08% |
| Hedera USDC → **Robinhood Chain** GOOGL (cross-chain) | $10 / $100 | 0.0327162 / 0.3433299 | 305.66 / 291.27 | 5.50% / 0.53% |

Fees: the protocol (solver) fee is at most 0.1% (`GET /fees/solver` → 0.1 USDC on 100) and is already included in quotes. We set no partner fee. Liquidity comes from the Robinhood Chain Uniswap pools (stock/USDG), which the solver uses to fill. Cross-chain delivery to Robinhood Chain works from Hedera USDC at the same cost, so Hedera cash can also buy Robinhood-chain stock.

## 3. Intent flow (`src/intent-flow.example.ts`, type-checked, not executed)
1. **Signer:** `EvmWalletProvider({ privateKey, chainId: ChainKeys.HEDERA_MAINNET, rpcUrl: hashio })`, using an ECDSA key.
2. **Tokens:** `sodax.swaps.getSupportedSwapTokensByChainId('hedera')`. Tickers listed after the SDK release are only reachable through `sodax.api.swaps`.
3. **Association:** `sodax.spoke.hedera.checkDestination` → `requestAssociation` if `not_associated`. Other reasons (`account_missing`, `frozen`, `kyc_not_granted`) are fatal.
4. **Quote:** `sodax.swaps.getQuote` → `quoted_amount`. Then `minOutputAmount = quoted × (1 − slippage)` and `getSwapDeadline(300n)`.
5. **Approve:** `isAllowanceValid` → `approve` (USDC only).
6. **Swap:** `sodax.swaps.swap({ params, walletProvider })`. This creates the intent on Hedera, relays it to the Sonic hub and notifies the solver. A result of `ok` is **not** a fill.
7. **Poll:** `sodax.swaps.getStatus({ intent_tx_hash: intentDeliveryInfo.dstTxHash })` until `SOLVED` (3) or `FAILED` (4). `NOT_FOUND` (-1) is not terminal right after submission. Over HTTP the equivalent is `POST /submit-tx` + `GET /submit-tx/status` (`pending → relaying → relayed → posting_execution → posted_execution → solved|failed`).
8. **Failure modes:**
   - quote too small (-23) or "no path" (stock→stock)
   - recipient not associated (the SDK refuses before signing)
   - `RELAY_TIMEOUT` / `EXECUTION_FAILED`
   - `failed` with the intent still open → `cancelIntent` to recover the funds
   - an expired deadline
   - sanctions screening rejection
   - a stale SDK token list
   - the HBAR 8-vs-18-decimals mix-up (always use `token.decimals`)

## 4. Fallback: SaucerSwap HBAR → USDC (`out/saucerswap.json`)
Contracts (from [docs](https://docs.saucerswap.finance/developers/contracts)):
- **V2 SwapRouter `0.0.3949434`** (`0x…3c437a`)
- V2 QuoterV2 `0.0.3949424`
- V1 RouterV3 `0.0.3045981` (`0x…2e7a5d`)
- WHBAR token `0.0.1456986`

The best V2 pool is USDC/WHBAR `0.0.3964804`, fee tier 0.15%.

- The **V2 QuoterV2 cannot be called on public endpoints.** Hashio returns `contract … is blacklisted` and the public mirror node `/contracts/call` returns 429 "Invalid request", even at low gas.
- **V1 `getAmountsOut` works** over Hashio and the mirror node: 10/100/1000 HBAR → **0.4819 / 4.8193 / 48.1819 USDC**, about 0.3% below the $0.04831 HBAR spot price.

For the treasury action, quote with V1 (or the REST `priceUsd`) to set `amountOutMinimum`, and execute through either router. Executing is a transaction, not a quote call, so the quoter block does not apply; this is unverified.

## 5. Hedera connectivity from this sandbox (`out/connectivity.json`)
| Check | Testnet | Mainnet |
|---|---|---|
| `@hashgraph/sdk` `AccountBalanceQuery(0.0.98)` over gRPC | ❌ | ❌ |
| JSON-RPC relay (hashio) `eth_chainId` / `eth_blockNumber` | ✅ 296 | ✅ 295 |
| Mirror node `/accounts/0.0.98`, `/blocks` | ✅ | ✅ |

The gRPC error is `GrpcServiceError … Status: INTERNAL, Code: 13: Received RST_STREAM with code 2 … Protocol error` on both networks. This sandbox's egress is an HTTPS CONNECT proxy that does not carry gRPC/HTTP2 or non-443 ports, so the failure reflects **this environment, not Hedera**. HCS `TopicMessageSubmitTransaction` goes over gRPC, so **the agent host must allow outbound gRPC to the consensus nodes (ports 50211/50212)**. Everything SODAX needs (relay + mirror) works over HTTPS.

## Reproduce
```bash
cd spikes/wp-05-hedera
pnpm install
pnpm all                 # tokens, quotes, saucerswap, connectivity -> out/*.json
STOCK=AAPL pnpm quotes   # any ticker from out/tokens.json
pnpm typecheck           # checks src/intent-flow.example.ts against the SDK types
```
No keys or env vars are needed. `out/` is re-included by this folder's `.gitignore`, because the root one ignores `out/`.
