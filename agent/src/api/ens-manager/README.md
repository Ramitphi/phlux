# api/ens-manager

`POST /admin/ens/manager` (WP-54) writes the **fund-manager agent's** records on the parent ENS name
(`ENS_PARENT`, default `phluxtrade.eth`). There is one Phlux agent, and the parent is its ENS identity.
Each `<handle>.phluxtrade.eth` is a **vault** name; vault records carry `phlux.manager = phluxtrade.eth`.
Logic: `src/ens/manager.ts`.

Auth is the same as `/admin/*`: `authorization: Bearer <ADMIN_TOKEN>` (403 if unset, 401 if wrong).

## What it writes (one resolver `multicall`, signed by `AGENT_PRIVATE_KEY`)

| Record                                        | Value                                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `agent-context` (ENSIP-26)                    | JSON: role `fund manager`, what it does, chains, venues, assets, policy summary, vaults `<handle>.<parent>` |
| `agent-endpoint[web]` / `agent-endpoint[a2a]` | `<PUBLIC_BASE_URL or request origin>/v1` · `/.well-known/agent.json`                                        |
| `url`                                         | `PUBLIC_WEB_URL`                                                                                            |
| `description`                                 | `Phlux fund-manager agent: trades every Phlux vault within its on-chain policy`                             |
| `phlux.hedera.account` / `phlux.hcs.topic`    | `HEDERA_ACCOUNT_ID` / `HCS_TOPIC_ID`                                                                        |
| ETH address (coin 60)                         | the agent address                                                                                           |

Nothing else on the parent is touched, in particular the `phlux.agent.<owner>` reverse records.

## Live switch

Dry run by default: returns `to`, `data`, `calls`, `records` and sends nothing. It broadcasts only with body
`{"live":true}` **and** `ENS_REGISTER_LIVE` not `"false"`. The signer must hold root setter roles on the
parent's resolver (checked with `hasRootRoles` first, 503 otherwise). The response then has `txHash` and `etherscan`.

## Run it

```bash
# 1) dry run: inspect records + calldata
curl -X POST https://api.phlux.trade/admin/ens/manager -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json'
# 2) live
curl -X POST https://api.phlux.trade/admin/ens/manager -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' -d '{"live":true}'
# 3) check
curl https://api.phlux.trade/v1/agents/phluxtrade.eth
```

Simulated on 2026-12-06 (`eth_call` from `0xde6e…9bb6` to resolver `0x2a4dF288…08b6a4`): succeeds, 8 calls, `estimateGas` ≈ 909k.
