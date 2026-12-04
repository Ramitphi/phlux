# api/ui (WP-32)

Free, rate-limited routes for the web app (no x402). CORS is added app-wide in `src/server.ts`.

| Route                          | Limit     | Response                                                                                                                                             |
| ------------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/ui/ask` `{text}`     | 10/min/IP | planner `AskResult`; notional > $100 → 400 `{error:'notional_too_large', maxUsd:100}`; unknown asset → 422. Logs to HCS only with `UI_LOG_HCS=true`. |
| `GET /v1/ui/activity?limit=50` | 60/min/IP | `{network, topicId, topicUrl, entries[]}` newest first, each with `hashscanUrl`. Mirror failure → 502.                                               |
| `GET /v1/ui/policy`            | 60/min/IP | `{defaults, previewMaxUsd, live:{orders, ensRegister}, hederaNetwork}`                                                                               |

Middleware is attached per route (not `use('*')`) so `/v1/ui/portfolio` (WP-34) is untouched.

Env read here (not yet in `src/env.ts`):

- `UI_ENABLED` — `false` → every route 404s. Default on.
- `UI_LOG_HCS` — `true` → `/ask` publishes its DecisionRecord to HCS (pipeline default logger), so the Activity page shows the user's asks. Default off: each log spends Hedera fees.
- `ORDERS_LIVE`, `ENS_REGISTER_LIVE` — `'true'` flips the `live` flags in `/policy`.
- `HCS_TOPIC_ID`, `HEDERA_NETWORK` — topic and network for `/activity`.
