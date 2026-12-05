# WP-29c: HCS topic bootstrap admin endpoint

- **Asked:** a token-guarded `POST /admin/hcs/topic` that creates the Phlux HCS decisions topic (memo `phlux decisions v1`, submit key = operator key) on `HEDERA_NETWORK`, publishes a first `hello` message and returns the topic id + next step; 409 if `HCS_TOPIC_ID` is already set unless `?force=true`; plus `GET /admin/hcs/status` (operator mirror balance, topic, network). No transactions from the AI session; SDK mocked in tests.
- **AI produced:** `agent/src/api/admin/` (Hono plugin, constant-time bearer check, README with the exact curl commands), `agent/src/hedera/hcs/topic.ts` (`sdkTopicAdmin`, `helloMessage`), tests in `agent/test/api/admin/`.
- **AI decisions to review:**
  - The hello message is not part of `hcsMessageSchema`, so it is sent as raw bytes through a new helper instead of `HcsLogger.publish`; `readTopic` skips it.
  - Admin key is opt-in via `?adminKey=true` (default: immutable topic, only submit key).
  - If the hello fails after the topic is created, the endpoint still returns 200 with the topic id (`hello.published: false`) so a paid topic id is never lost.
  - Missing Hedera credentials → 503 `hedera_credentials_missing`; SDK failure → 502 `topic_create_failed`.
- **Human decided:** endpoint shape, auth, refusal rules (orchestrator brief, approved by the builder). The builder runs the curl against the deployed agent; no transaction was sent from this session.
- **Key files:** `agent/src/api/admin/index.ts`, `agent/src/api/admin/README.md`, `agent/src/hedera/hcs/topic.ts`, `agent/test/api/admin/admin.test.ts`, `agent/test/api/admin/topic.test.ts`.
