# hedera/hcs

HCS log for the agent (WP-15): one topic per agent; the submit key is the agent's ECDSA key.

- `schema.ts`: zod wire format. Each message is a JSON object with a `kind` discriminator:
  `decision` (DecisionRecord v1 + `kind`) or `ledger` (`{v:1, kind:'ledger', ts, type:'revenue'|'cost', amount, token, counterparty, ref}`).
  The message is capped at 4 chunks (4096 B). An oversized decision has its `reasoning` cut, ending in `…[truncated]`.
- `logger.ts`: `createHcsLogger` / `hcsLoggerFromEnv` → `createTopic({memo})`, `publish(topicId, msg)`.
  Without `HEDERA_ACCOUNT_ID` + `HEDERA_PRIVATE_KEY` it runs in **dryRun** (pino only).
  Submission is gRPC, which is blocked in the dev sandbox, so it only runs live from a deployed host.
- `mirror.ts`: `readTopic(topicId, {limit, order})` over mirror REST: base64 decode, chunk reassembly, invalid entries skipped. Also has the HashScan link helpers.
- `scripts/smoke.ts`: live read-only mirror check, `pnpm tsx src/hedera/hcs/scripts/smoke.ts [topicId]`.
