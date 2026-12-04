# WP-26 spike: x402 feasibility for Phlux's agent API

Probed on 2026-12-04. Library versions: `@x402/{core,express,hedera,evm,fetch}` **2.33.0** (2026-12-01), `@x402/hono` 2.33.0, `@x402/axios` 2.32.0.

## Verdict: feasible. Build it on `@x402/*` v2.

| Rail | Network id | Facilitator | Server lib | Client lib |
|---|---|---|---|---|
| Hedera USDC (HTS) | `hedera:mainnet` / `hedera:testnet` | **Blocky402** `api.blocky402.com` / `api.testnet.blocky402.com` | `@x402/express` (or `@x402/hono`) + `@x402/hedera/exact/server` | `@x402/fetch` + `@x402/hedera/exact/client` |
| Base USDC | `eip155:8453` (`eip155:84532` for testing) | **Coinbase CDP** `api.cdp.coinbase.com/platform/v2/x402` (testing: `x402.org/facilitator`) | same + `@x402/evm/exact/server` | `@x402/fetch` + `@x402/evm/exact/client` |

One `x402ResourceServer` takes several facilitator clients and one scheme per network. A single 402 lists both rails, and the client pays the first one it can (see `out/live-402-quote.json`, produced by the live testnet facilitators). There is **no `x402-hedera` package** on npm. Hedera support is the official `@x402/hedera`. The axios interceptor is now `@x402/axios`; the v1 `x402-axios` / `withPaymentInterceptor` is legacy (v1 has no Hedera).

## Facilitators (`out/facilitators.json`, from `npm run facilitators`)

| Facilitator | `/supported` | Kinds | API key | Fees |
|---|---|---|---|---|
| Blocky402 mainnet | 200, open | `exact` @ `hedera:mainnet`, feePayer `0.0.10571514` | Docs: `X-Api-Key: b402_…` on mainnet ("coming soon"). `/verify` with no key reached validation (400, not 401), so whether a key is enforced is unknown. | Not published. The facilitator pays the Hedera network fee. Docs list limits of 10 req/s, 10k settlements/day and 300k/month per key. |
| Blocky402 testnet | 200, open | `exact` @ `hedera:testnet` (`cryptoTransfer` + `transferExecutor`), `eip155:80002`, Solana devnet | none (100 req/min per IP) | free |
| x402.org | 200, open | `exact`/`upto`/`batch-settlement` @ Base Sepolia, plus `hedera:testnet` (feePayer `0.0.9185802`), Solana, Aptos, Stellar… | none | free (testnet only) |
| Coinbase CDP | **401 without a key** | per docs: Base, Base Sepolia, Polygon, Arbitrum, Solana… (**no Hedera**) | **CDP API key id + secret** (JWT), even for `/supported` | first 1,000 settlements/month free, then **$0.001/tx**; verify is free |

Assets come from the library default tables: Hedera USDC `0.0.456858` (mainnet) / `0.0.429274` (testnet), 6 decimals; Base USDC `0x8335…2913` / Sepolia `0x036C…CF7e`. `$0.005` = `amount: "5000"`. HBAR (`asset: "0.0.0"`, tinybars) is also accepted by the Hedera scheme.

## Hedera mechanics

- **What the payer signs:** a partially signed Hedera `TransferTransaction` (payer → `payTo` for the HTS token), base64 in `payload.transaction`. This is not EIP-3009. The facilitator verifies the payer signature and runs a preflight, then adds its fee-payer signature and submits. Source: docs.hedera.com/solutions/ai/x402/exact-scheme, and `@x402/hedera` `verifyCryptoTransfer`.
- **Fees:** the facilitator (`extra.feePayer`, a `0.0.x` id) pays the Hedera network fee. The payer pays only the price.
- **Settlement:** settle waits for the consensus receipt (`createHederaSignAndSubmitTransaction`). Hedera finality is a few seconds; not measured here (no funded key). Base: about one block (~2 s).
- **`payTo`:** a `0.0.x` account id. The default `aliasPolicy: "reject"` rejects aliases. For HTS USDC the `payTo` account **must be associated with the token** (otherwise `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT`).
- **Bonus, `transferExecutor`:** Blocky402 testnet advertises executor contracts that let a *contract-controlled* account (a vault or smart account) pay. That would let a Phlux Hedera vault pay fees itself later. It is testnet-only and experimental.

## Payer = vault owner (for `/v1/intents`)

The facilitator's `/verify` response carries the verified payer, and core passes it to an `onAfterVerify` hook **before the route handler runs and before anything settles**.

- Hedera (`@x402/hedera/dist/esm/exact/facilitator/index.mjs`, `verifyCryptoTransfer`):
  ```js
  const payers = inferPayers(payerTransfers);   // accounts debited in the signed TransferTransaction
  const payer = payers[0]?.accountId ?? "";
  ... signer.verifyPayerSignature({ payer: sender.accountId, ... })   // each debited account must have signed
  return { isValid: true, invalidReason: void 0, payer };
  ```
- Base (`@x402/evm/dist/esm/exact/facilitator/index.mjs`): `const payer = eip3009Payload.authorization.from;` (the EIP-712 signature is checked against it).
- Types (`@x402/core`): `VerifyResponse.payer?: string`, `SettleResponse.payer?: string`, `AfterVerifyHook = (ctx: VerifyResultContext) => Promise<void | { abort: true; reason; message? } | …>`, with `ctx.result.payer` and `ctx.transportContext.request.adapter.getBody()`.

`src/server.ts` uses that hook. It looks up the vault owner for `body.ens`, and **aborts with 402 `payer_not_vault_owner`** if they differ (tested in `test/server.test.ts`). Hedera ids compare exactly; EVM addresses compare case-insensitively.

## Keys and accounts needed

- **Hedera `payTo` account** (Phlux agent account, `0.0.x`), associated with USDC `0.0.456858`. This is also the "Most Profitable Agent" revenue account. No facilitator key is needed on testnet. A Blocky402 mainnet key (`b402_…`) may be needed.
- **CDP API key** (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`) for the Base mainnet facilitator, plus an EVM `payTo` address on Base.
- For tests only: a funded Hedera testnet account with testnet USDC, and/or a Base Sepolia wallet with faucet USDC.

## Risks

1. **The facilitator is trusted for `payer`.** The auth decision relies on Blocky402/CDP's `/verify`. That is acceptable for a hackathon. Hardening: decode the payload ourselves (EVM `authorization.from`; Hedera: parse the tx with `@hiero-ledger/sdk`) and cross-check.
2. **Verify-then-execute-then-settle.** The default `authorization` flow settles *after* the handler. A trade could execute and then settlement fail (lost fee, not lost funds). Options: use `extra.paymentFlow: "upfront"` for `/v1/intents` (settle first), but then `afterVerify` may not run and the owner check moves to `onAfterSettle` or the handler. Alternatively accept the fee risk.
3. **Payer → handler plumbing uses a private field.** `ExpressAdapter.req` is TS-private, read through a cast (`src/server.ts`). Pin the library version, or switch to Hono or a custom adapter.
4. **Blocky402 mainnet status is ambiguous** (key "coming soon" vs a live `hedera:mainnet` kind; fees unpublished). Fallback: x402.org also supports `hedera:testnet`, and the official `@x402/hedera` facilitator can be self-hosted with our own fee-payer account.
5. **CDP has no Hedera support**, so the two rails need two facilitators. Core handles this, but `/supported` from both is fetched at startup, and a 401 from CDP (missing key) fails the middleware.
6. **Library churn.** v2.33 was released 3 days ago and the Hedera `transferExecutor` APIs are new. Pin exact versions (lockfile committed).

## Reproduce

```bash
cd spikes/wp-26-x402
npm ci
npm run facilitators            # GET /supported on all 4 facilitators -> out/facilitators.json
npm test                        # 402 body, agent card, payer==owner gating (stubbed facilitators, offline)
npm run typecheck               # includes src/client.example.ts
npm run server                  # testnet mode, live facilitators, on :4021
curl -si 'localhost:4021/v1/quote?asset=GOOGL&side=buy&notionalUsd=100'   # 402 + PAYMENT-REQUIRED header
curl -s localhost:4021/.well-known/agent.json
# env: PHLUX_X402_MODE=mainnet (needs CDP key), PHLUX_HEDERA_PAYTO=0.0.x, PHLUX_EVM_PAYTO=0x…
```

No payments were made. Testnet payment needs funded testnet keys, which this session doesn't have.
