# scheduler (WP-18 / WP-56)

One Phlux agent, the fund manager, manages every user vault. Every 15 minutes it looks at each
vault's holdings, decides whether a **relocation** (sell where the stock is rich, buy the same stock
where it's cheaper) or a **cash rebalance** pays after **all** costs, moves the money when it does,
and logs its reasoning for every vault to HCS, including `hold`.

## How a run works

`POST /admin/scheduler/run` (`src/api/scheduler`) → `runScheduler` (`index.ts`) with live deps (`live.ts`).

1. **Discover vaults**: `VaultCreated(owner, vault)` logs from the factory on Base and Robinhood
   (`factoryFor` / `FACTORY_DEPLOYMENTS` in `@phlux/config`, chunked `eth_getLogs`), plus
   `SCHEDULER_VAULTS`. If logs fail (RPC limits) the env list is used and the summary says so.
   At most 25 vaults per run.
2. **Per vault** (sequential; one bad vault never stops the run):
   - **Open pending relocation?** (newest `pending` record on HCS for this vault with no later
     `done` / `expired`). Cash on the target chain ≥ 95% of the expected amount → **buy** and log
     `done`. Older than 6h → log `expired` (the cash stays in the vault). Otherwise log `pending`.
   - Otherwise read balances (cash on Base / Robinhood / Arbitrum + every stock token in config on
     Base and Robinhood), quote a Uniswap **sell** of each held token and a **buy** of the same asset
     on every other venue/chain, drop outliers and stale quotes, and run `relocationOpportunity`
     (gas both sides + cash rebalance cost if the buy chain lacks cash).
   - **Relocate** only if net ≥ `REBALANCE_MIN_BPS` **and** ≥ `REBALANCE_MIN_USD`:
     - same chain (e.g. Robinhood GOOGL ↔ Ondo GOOGL on Robinhood Chain): `executeTrade` sell, then buy
       with the sale's guaranteed `minOut`, each waiting for its receipt;
     - cross chain, target already funded: sell on A, buy on B with B's cash;
     - cross chain, target not funded: sell on A, `bridgeCash` the proceeds A→B via LI.FI with the
       vault (same CREATE2 address) as receiver, log `pending`; a later run buys.
   - **Rebalance**: idle cash on Arbitrum (no stock venue) ≥ the USD threshold and cost ≤ the bps
     threshold is bridged to Base.
   - Otherwise **hold**, with the best pair's numbers.
3. At most one money-moving action per vault per run and **3 per run**. Vault caps / pause are
   enforced by `executeTrade` and the contract; market-closed follows `POLICY_ALLOW_MARKET_CLOSED`.
4. **HCS**: one decision record per vault per run, tagged `owner` + `vault` (so Activity and the
   Portfolio timeline show it), with an optional `scheduler` field
   (`action`, asset, chain, gross/cost/net, threshold, `ref` linking pending → done/expired).
   Pending state is read back from the mirror node (last 7h, paginated) plus an in-process copy.

## Env

| Var | Default | Meaning |
| --- | --- | --- |
| `ADMIN_TOKEN` | (none) | Bearer token for the route (403 when unset) |
| `REBALANCE_MIN_BPS` | 100 | Minimum net gain in bps of the sale |
| `REBALANCE_MIN_USD` | 10 | Minimum net gain in USD |
| `REBALANCE_LIVE` | on | `false` = plan only. Sends also need `AGENT_PRIVATE_KEY` and `EXECUTE_LIVE`≠`false` |
| `SCHEDULER_VAULTS` | | `owner:vault,vault,...` added to the factory list |
| `SCHEDULER_LOG_CHUNK` | 10000 | Blocks per `eth_getLogs` |
| `HCS_TOPIC_ID`, `HEDERA_*` | | HCS logging + pending-state reads |
| `POLICY_ALLOW_MARKET_CLOSED` | unset | `true` = trade outside US market hours |

## GitHub Actions setup (builder)

`.github/workflows/scheduler.yml` runs `*/15 * * * *` and on manual dispatch (with a dryRun box).

1. Repo **secret** `PHLUX_ADMIN_TOKEN` = the agent deployment's `ADMIN_TOKEN`.
2. Optional repo **variable** `PHLUX_API_URL` (default `https://api.phlux.trade`).

## Manual run (demo)

```bash
# plan only, one vault
curl -sS -X POST "$PHLUX_API_URL/admin/scheduler/run" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"dryRun":true,"vault":"0x23827f11B22D74e849D0835A0cB043ef2fbe7F77"}' | jq
# real run over every vault (moves money above the threshold)
curl -sS -X POST "$PHLUX_API_URL/admin/scheduler/run" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{}' | jq
```

## Clickable admin actions (no CLI): `.github/workflows/phlux-admin.yml`

1. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:
   `PHLUX_ADMIN_TOKEN` = the agent's `ADMIN_TOKEN` (optional **variable** `PHLUX_API_URL`).
2. **Actions → "Phlux admin" → Run workflow**, pick an action, tick **live** only for a real run:
   - `scheduler-run` → `POST /admin/scheduler/run {"dryRun": !live}`
   - `hedera-buy` → `POST /admin/hedera/buy {"asset":"GOOGL","notionalUsd":<notional>}` (idempotency key
     `gha-<run id>` when live). The route is live by default; `HEDERA_ACTION_LIVE=false` on Vercel turns it into a dry run.
   - `ens-manager` → `POST /admin/ens/manager {"live": <live>}`
3. The JSON response is pretty-printed in the log and in the run's summary page; the job fails on non-2xx.
   The token is passed via env and never echoed.
