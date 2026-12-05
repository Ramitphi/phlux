# WP-17b: POST /v1/execute

## What was asked
An operator-only route that triggers the WP-17 executor. The split from WP-17 keeps each PR near the size limit.

## What the AI produced
- `agent/src/api/execute/index.ts`: a Hono route plugin.
  - Auth: `Authorization: Bearer <ADMIN_TOKEN>`, compared in constant time (`timingSafeEqual` over SHA-256 digests).
  - If `ADMIN_TOKEN` is unset, the route returns 503.
  - The body is validated with zod. The issuer token is resolved from `@phlux/config` `tokensFor`.
  - `dryRun` defaults to `true`.
- `agent/test/executor/route.test.ts`: tests for auth, validation, the default dry run and error mapping.

## What the human decided
- The route is disabled unless `ADMIN_TOKEN` is set.
- A dry run also requires the token.

## Uniswap integration
None directly. The route calls `executeTrade` (see WP-17.md).
