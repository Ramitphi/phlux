# WP-23b: Policy page + Onboard wired to the real ENS API

## What was asked
Orchestrator brief: build the Policy screen from `GET /v1/ui/policy` (WP-32) and rewrite Onboard to use
the ENS agent API from WP-20 (`GET /v1/agents/:name` availability, `POST /v1/agents` dry-run preview),
with clear error states and no silent mocks.

## What the AI produced
- `web/src/lib/policy.ts`: local API types, `fetchUiPolicy`, plain-English `describeLimits`, the owner/agent
  function lists that mirror `onlyOwner`/`onlyAgent` in `contracts/src/PhluxVault.sol` (PR #12).
- `web/src/lib/onboard.ts`: dry-run body builder (owner address on ethereum/base/robinhood, optional Hedera
  id from `localStorage['phlux.hederaAccount']`), availability check (404 = available), preview call,
  error-code explanations, record flattening, `NEXT_PUBLIC_VAULT_FACTORY` validation.
- `web/src/app/(app)/policy/page.tsx`, `web/src/app/(app)/onboard/page.tsx` (no longer uses `api.createAgent`).
- Unit tests: `web/test/policy.test.ts`, `web/test/onboard.test.ts`.

## What the human decided
Scope, API contract and owned files were set by the orchestrator/builder. No transactions are sent.

## Verification note
`phlux-fcm3.vercel.app` was not reachable from the build sandbox, so the UI was checked with Playwright
against mocked responses matching the WP-20/WP-32 contracts.

## Uniswap integration
None touched.
