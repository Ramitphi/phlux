# api/hedera-action

`POST /admin/hedera/buy` (WP-51): the agent **decides** and then **executes** one DeFi action on Hedera.
It buys a tokenized stock on SODAX for its own account (`HEDERA_ACCOUNT_ID`). Logic: `src/orders/hedera-action.ts`; live wiring: `src/orders/hedera-action-live.ts`.

Auth is the same as `/admin/*`: `authorization: Bearer <ADMIN_TOKEN>` (403 if unset, 401 if wrong).

## Flow
1. **Decide:** the full quote pipeline runs (every venue, reference, ranking, policy). It trades only on `decision: execute`. `POLICY_ALLOW_MARKET_CLOSED` applies: when it is unset and the market is closed, the result is `wait` → `status: not-executed`. If SODAX/Hedera isn't the cheapest venue, `reasons` says so: the action buys on Hedera on purpose, so the agent holds a Hedera position.
2. **Associate:** if the account isn't associated with the stock's HTS token (GOOGL `0.0.10880462`), the agent first sends a `TokenAssociateTransaction` and waits up to 20 s for the mirror node to show it.
3. **Swap:** the existing SODAX live path (`orders/live.ts` → `executeIntent`) runs with recipient = the agent account. Under $100 the input is HBAR.
4. **Log:** one HCS decision message with the association tx id and swap tx hashes (`HCS_TOPIC_ID`).
   The response includes HashScan links: `association.url`, `swap.urls`, `hcs.url`.

## Guardrails
| Guardrail | Setting |
| --- | --- |
| Live switch | `HEDERA_ACTION_LIVE=true` turns it on. Otherwise it's a dry run: it decides, checks association, returns the `plan`, and sends nothing (no tx, no HCS) |
| Max size | `notionalUsd ≤ HEDERA_ACTION_MAX_USD` (default 5); SODAX minimum $2 |
| Rate | 3 live calls per UTC day per instance (429 `daily_limit`); dry runs don't count |
| Idempotency | optional `idempotency-key` header (or `idempotencyKey` in the body) replays the stored result |

## Vercel env
`ADMIN_TOKEN`, `HEDERA_ACTION_LIVE=true`, `HEDERA_ACCOUNT_ID=0.0.10977024`, `HEDERA_PRIVATE_KEY` (ECDSA hex),
`HEDERA_NETWORK=mainnet` (default), `HCS_TOPIC_ID=0.0.10978123`, optional `HEDERA_ACTION_MAX_USD`, `RPC_URL_HEDERA`,
`POLICY_ALLOW_MARKET_CLOSED=true` (needed to trade on a weekend). Redeploy after changing env.

## Run it
```bash
# 1) dry run first (before setting HEDERA_ACTION_LIVE): inspect decision, reasons, plan
curl -s -X POST https://api.phlux.trade/admin/hedera/buy \
  -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"asset":"GOOGL","notionalUsd":3}'
# 2) live (after HEDERA_ACTION_LIVE=true + redeploy): same call, with an idempotency key
curl -s -X POST https://api.phlux.trade/admin/hedera/buy \
  -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -H 'idempotency-key: googl-1' -d '{"asset":"GOOGL","notionalUsd":3}'
# → {"status":"filled","association":{"status":"sent","url":"https://hashscan.io/mainnet/transaction/0.0.10977024-…"},
#    "swap":{"urls":["https://hashscan.io/mainnet/transaction/0x…"]},"hcs":{"url":"…","sequenceNumber":N},…}
```
A failure returns 502 with `status: failed` and `error` (the failure is still logged to HCS as `reject`). Note: the swap tx is the SODAX
intent creation on Hedera. Fill is asynchronous, so check the GOOGL balance on HashScan for account 0.0.10977024.
