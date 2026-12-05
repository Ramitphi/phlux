# api/admin

Operator-only endpoints for bootstrapping the HCS decisions topic (WP-29c). Mounted at `/admin`.
Every request needs `authorization: Bearer <ADMIN_TOKEN>` (constant-time compare).

| Status | Meaning |
| --- | --- |
| 403 `admin_token_required` | `ADMIN_TOKEN` is not set on the server: the endpoints are off. |
| 401 `unauthorized` | Missing or wrong bearer token. |

## Env

| Var | Use |
| --- | --- |
| `ADMIN_TOKEN` | Enables `/admin/*`. Long random string, e.g. `openssl rand -hex 32`. |
| `HEDERA_NETWORK` | `mainnet` (default) or `testnet`. |
| `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY` | Operator that pays for and owns the topic (ECDSA hex key). |
| `HCS_TOPIC_ID` | If set, `POST /admin/hcs/topic` refuses with 409 unless `?force=true`. |
| `AGENT_ENS_NAME` | `agent` field of the hello message (default `phlux.eth`). |

## `GET /admin/hcs/status`

Network, operator balance (mirror node `GET /api/v1/accounts/{id}`) and the configured topic.

```bash
export AGENT_URL=https://<your-agent>.vercel.app
export ADMIN_TOKEN=<the value set in Vercel>
curl -s "$AGENT_URL/admin/hcs/status" -H "authorization: Bearer $ADMIN_TOKEN"
# {"network":"mainnet","operator":{"accountId":"0.0.x","hasKey":true,"balance":{"tinybars":…,"hbar":…}},"topicId":null,"topicUrl":null}
```

## `POST /admin/hcs/topic`

Sends **real Hedera transactions** (≈$0.01 topic create + ≈$0.0001 message on mainnet):

1. `TopicCreateTransaction`, memo `phlux decisions v1`, submit key = operator key (only Phlux can write).
   `?adminKey=true` also sets the operator as admin key (lets it update/delete the topic later).
2. One first message `{"v":1,"kind":"hello","agent":"phlux.eth","ts":"…"}`. Topic readers
   (`readTopic`) skip it since it is not a decision/ledger message.

```bash
curl -s -X POST "$AGENT_URL/admin/hcs/topic" -H "authorization: Bearer $ADMIN_TOKEN"
# {"topicId":"0.0.N","network":"mainnet","hashscanUrl":"https://hashscan.io/mainnet/topic/0.0.N",
#  "hello":{…,"sequenceNumber":1,"published":true},"next":"set HCS_TOPIC_ID=0.0.N in Vercel and redeploy"}

# Already have HCS_TOPIC_ID set and really want a new topic:
curl -s -X POST "$AGENT_URL/admin/hcs/topic?force=true" -H "authorization: Bearer $ADMIN_TOKEN"
```

Then set `HCS_TOPIC_ID` in Vercel, redeploy, and re-run the status call to confirm.

Other errors: 409 `topic_exists`, 503 `hedera_credentials_missing`, 502 `topic_create_failed`
(message from the SDK, e.g. `INSUFFICIENT_PAYER_BALANCE`). If the hello fails after the topic
was created, the response is still 200 with `hello.published: false`, so the id is never lost.

**Note:** Hedera SDK submission uses gRPC to consensus nodes; this works on Vercel but not in the
Claude dev sandbox.
