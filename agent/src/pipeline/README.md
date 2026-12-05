# pipeline

`quotePipeline(req, deps)` serves `GET /v1/quote` (WP-29):

1. **Venues**: every plugin from `loadVenues()` × every tradeable chain it `supports()` × every issuer token from `tokensFor(asset, chain)`, all in parallel, ~8 s timeout each. A failing venue lands in `errors[]` as `{venue, chain, token, error}`; it never fails the request.
2. **Reference**: `referencePrice()` over `loadReferenceSources()` (Chainlink primary, Pyth cross-check when `PYTH_API_KEY` is set).
3. **Ranking**: `rankQuotes()` on all-in effective price. With `?vault=0x…`, cash per chain is read via viem (`cash.ts`). Without it, every chain counts as funded and the reasons say rebalance cost is left out.
4. **Policy**: `evaluate()` with `DEFAULT_POLICY` (max $100/trade, $500/day, all config assets, 100 bps slippage, 30 s quote age).
5. **HCS**: the DecisionRecord is published fire-and-forget with a timeout. `hcs.status` is `dry-run` without Hedera creds, `logged` when submitted, `skipped` with no topic.

No live quote at all → `source: "mock"` with illustrative rows and decision `wait`.

`buy` sends `notionalUsd` in the chain's cash-token base units (USDC on Ethereum/Base, USDG on Robinhood; SODAX picks USDC or HBAR itself). `sell` sizes the order as `notionalUsd / reference` shares.

## Env

| Var | Needed for | Notes |
| --- | --- | --- |
| `UNISWAP_API_KEY` | Uniswap venue | **Set the real key on Vercel** (no proxy there). The adapter reads it (`venues/uniswap/index.ts`); in the sandbox the proxy injects it. |
| `PYTH_API_KEY` | Pyth cross-check | Optional. |
| `RPC_URL_ETHEREUM`, `RPC_URL_BASE`, `RPC_URL_ROBINHOOD` | Chainlink reads, vault cash | Optional; public RPC fallbacks from `@phlux/config`. |
| `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY`, `HEDERA_NETWORK` | HCS logging | Absent → dry-run. |
| `HCS_TOPIC_ID` | HCS logging | Required for real logging; without it (and with creds) logging is `skipped`. |
| `MAX_QUOTE_DIVERGENCE_BPS` | outlier filter | Default `1000` (10%). Quotes further than this from the reference move from `ranked` to `errors` (thin or broken pools). No reference → no filter. |
| `AGENT_ENS_NAME` | DecisionRecord `agent` | Default `phlux.eth`. |
| `X402_PAYTO_HEDERA_ACCOUNT` | the paid route | See `payments/`. |

## Live check (dev only, no payment)

```sh
cd agent && NODE_USE_ENV_PROXY=1 pnpm tsx scripts/live-quote.ts GOOGL buy 50 [0xVault]
```

`NODE_USE_ENV_PROXY=1` makes Node's fetch use the sandbox proxy.
