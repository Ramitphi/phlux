# WP-36b: `/v1/accounts` API (x402 or OwnerAuth)

- **Asked:** a `/v1/accounts` plugin over the WP-36 core: `POST /` (x402 at `ACCOUNT_OPEN_PRICE_USD`, default $0.10, or OwnerAuth), `GET /:owner`, `POST /:owner/intents` (x402 at the quote price or OwnerAuth; payer/signer must equal owner), `GET /:owner/deposit`.
- **AI produced:** `agent/src/api/accounts/index.ts`, `agent/test/accounts/api.test.ts`.
- **Decisions:**
  - A request with `auth` and no payment header uses the signature; anything else goes to the paywall. The body is validated before any 402, and an owner refusal inside the paywall returns non-2xx, so x402 does not settle it.
  - `ExecuteFn`, LLM, pipeline, chain client and mirror lookup are injectable; tests run offline with the WP-26 stub facilitator.
  - Deposit info lists the vault + cash token per chain from `@phlux/config`; LI.FI "any chain" is noted as a follow-up.
  - Builder update: the payer's rail is read from the x402 payment header (`accepted.network`; `paid()` doesn't expose it in context). `eip155:*` → payer is the owner; `hedera:*` → mirror alias. `payerNetwork` is injectable.
  - Intents use the WP-17 executor (`executeTrade`) by default (`agent/src/api/accounts/execute.ts`). It runs on the winning EVM row against the owner's vault, with `dryRun` true unless the body sends `dryRun:false`; the executor's EXECUTE_LIVE + AGENT_PRIVATE_KEY gates still apply. A Hedera winner returns the plan. The executor result (dry_run, sent, needs_rebalance, blocked, …) and executor errors are returned as `execution`.
- **Key files:** `agent/src/api/accounts/index.ts`, `agent/src/api/accounts/execute.ts`.
- **Uniswap integration:** none touched directly.
- **Human:** pending review/merge.
