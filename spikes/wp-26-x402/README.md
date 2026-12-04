# WP-26 spike: x402 feasibility for Phlux's agent API

Probed on 2026-12-04. Library versions: `@x402/{core,express,hedera,evm,fetch}` **2.33.0** (2026-12-01), `@x402/hono` 2.33.0, `@x402/axios` 2.32.0.

## Verdict: feasible. v1 = Hedera only (USDC + HBAR via Blocky402, no key needed).

Orchestrator decision (2026-12-04): **v1 accepts x402 on Hedera only**. The server builds its 402 `accepts` list from `PAYMENT_OPTIONS` in `src/config.ts`. v1 enables Hedera USDC + HBAR. Base entries exist but are `enabled: false`, so adding a chain is config-only (proven by the test "adding Base USDC is config-only").

| | v1 (by Sunday) |
|---|---|
| Networks | `hedera:testnet` for the demo, `hedera:mainnet` live |
| Tokens | USDC (HTS `0.0.456858` / testnet `0.0.429274`), HBAR (`0.0.0`, tinybars, priced from an HBAR/USD rate) |
| Facilitator | Blocky402 (`api.blocky402.com` / `api.testnet.blocky402.com`) |
| Server | `@x402/express` 2.33.0 + `@x402/hedera/exact/server` (`@x402/hono` also works) |
| Client | `@x402/fetch` + `@x402/hedera/exact/client` + `createClientHederaSigner` (`@hiero-ledger/sdk`) |

There is **no `x402-hedera` package** on npm. Hedera support is the official `@x402/hedera`. `@x402/axios` 2.32.0 is the v2 axios interceptor; v1 `x402-axios` / `withPaymentInterceptor` has no Hedera. The live 402 from the real Blocky402 testnet is in `out/live-402-quote.json`.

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

## Pay-and-deliver on Hedera (trade funding, one-shot mode)

The caller pays notional + fee over x402. Phlux buys the stock and delivers the token to the payer, holding funds only during execution.

1. `POST /v1/orders {asset, notionalUsd, recipient?}`. A plain middleware **before** the x402 middleware validates the cap (≤ $100 v1). It then checks that the recipient (default: the payer, known only after payment, so the caller must also send `recipient`) is **associated with the stock token**. Use the mirror node `GET /api/v1/accounts/{id}/tokens?token.id=…`, or `max_automatic_token_associations` = -1 or free slots (WP-05). If not, reply 409 "associate token 0.0.x first", before any payment.
2. Price = **DynamicPrice** (`(ctx) => Price` in `@x402/core`): notional + fee. USDC → `$x`. HBAR → tinybars at the live rate plus a ~1% buffer, with the unused buffer refunded.
3. Use **`extra.paymentFlow: "upfront"`**. Both Hedera transfer methods support it. Funds settle into the Phlux agent account **before** the handler runs. The default `authorization` flow would execute the trade before collecting funds. `SettleResponse.payer` gives the refund address.
4. Handler: HBAR → USDC on SaucerSwap if needed, then a SODAX intent on Hedera, then transfer the stock token to the recipient. Every step goes to the HCS decision log and the revenue/cost ledger (Most Profitable Agent).
5. **Failure → refund**: a `TransferTransaction` from the agent account back to `payer` for the full amount (or the amount minus network costs, per policy). The HCS log records the refund tx id. x402 has no refund primitive; refunds are app-level.
6. **Cross-chain delivery to Robinhood Chain**: the same flow, but the SODAX intent's destination is Robinhood Chain with `recipient` set to an EVM address. Feasibility depends on the WP-05 findings (SODAX routes and fill time).

Suitability at ≤ $100:
- `exact` fits, because the buy is "spend exactly N USD".
- `upto` isn't offered on Hedera (Blocky402 and x402.org list only `exact`).
- The quote's validity window is `maxTimeoutSeconds` = 300 s, but a Hedera transaction is valid for at most 180 s, so the client must sign right after the 402.
- Settlement waits for consensus (a few seconds).
- Custody risk is bounded by the per-order cap plus a daily cap on the agent account.

## Payment matrix (roadmap, research only; not implemented or tested)

| Option | Facilitator | Scheme | Key | Status |
|---|---|---|---|---|
| Hedera USDC / HBAR | Blocky402 | `exact` (cryptoTransfer) | testnet none; mainnet maybe `X-Api-Key` | **v1, works** (live 402) |
| Base USDC | CDP (x402.org for Sepolia) | `exact` EIP-3009, also `upto` / Permit2 | CDP key | needs key; config-only to enable |
| Arbitrum, Polygon USDC | CDP | `exact` | CDP key | needs key (per CDP docs) |
| Solana USDC | CDP / x402.org | `exact` | CDP key | needs key + `@x402/svm` |
| Ethereum USDC | **self-facilitated**: `@x402/evm` facilitator scheme + our signer (`toFacilitatorEvmSigner`) submits `transferWithAuthorization` (USDC FiatTokenV2 supports EIP-3009) | `exact` | none, but we pay L1 gas (~$0.5–5), which kills small fees | possible, not worth it for v1 |
| USDG on Robinhood Chain (4663) | self-facilitated | EIP-3009 if supported | none | **unverified**: Robinhood RPC not reachable from this sandbox. Check for the `transferWithAuthorization` selector `0xe3ee160e` onchain. |
| Any ERC-20 | self or CDP | `exact`/`upto` with `assetTransferMethod: "permit2"` (supported by `@x402/evm` 2.33) | as per chain | roadmap; convert to USDC with the Uniswap Trading API |

**Normalization (roadmap):** a payment that arrives in another token or on another chain than the winning venue is converted before the trade:
- same chain: Uniswap swap
- cross-chain EVM: LI.FI
- Hedera ↔ Robinhood/EVM: SODAX
- HBAR → USDC: SaucerSwap

The ranking adds this conversion cost per venue as the funding term (`rebal_c`, ARCHITECTURE §3) when comparing venues, so a venue on the payer's own chain wins ties.

## Keys and accounts needed

- **Hedera `payTo` account** (the Phlux agent account, `0.0.x`), associated with USDC `0.0.456858` and, for pay-and-deliver, with each stock token it buys. It doubles as the "Most Profitable Agent" revenue account. No facilitator key is needed on testnet. A Blocky402 mainnet key (`b402_…`) may be needed.
- v1 needs **no CDP key**. Roadmap only: `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` plus an EVM `payTo`.
- For an end-to-end testnet payment: a funded Hedera testnet payer account with testnet USDC (or just HBAR).
- `PHLUX_HBAR_USD` is stubbed. Production needs a live HBAR/USD source.

## Risks

1. **The facilitator is trusted for `payer`.** The auth decision relies on Blocky402/CDP's `/verify`. That is acceptable for a hackathon. Hardening: decode the payload ourselves (EVM `authorization.from`; Hedera: parse the tx with `@hiero-ledger/sdk`) and cross-check.
2. **Verify-then-execute-then-settle.** The default `authorization` flow settles *after* the handler. A trade could execute and then settlement fail (lost fee, not lost funds). Options: use `extra.paymentFlow: "upfront"` for `/v1/intents` (settle first), but then `afterVerify` may not run and the owner check moves to `onAfterSettle` or the handler. Alternatively accept the fee risk.
3. **Payer → handler plumbing uses a private field.** `ExpressAdapter.req` is TS-private, read through a cast (`src/server.ts`). Pin the library version, or switch to Hono or a custom adapter.
4. **Blocky402 mainnet status is ambiguous** (key "coming soon" vs a live `hedera:mainnet` kind; fees unpublished). Fallback: x402.org also supports `hedera:testnet`, and the official `@x402/hedera` facilitator can be self-hosted with our own fee-payer account.
5. **Roadmap, multi-facilitator:** CDP has no Hedera support, so EVM rails need a second facilitator. Core supports several, but a 401 from CDP's `/supported` (missing key) fails middleware start-up.
6. **Library churn.** v2.33 was released 3 days ago and the Hedera `transferExecutor` APIs are new. Pin exact versions (lockfile committed).
7. **Pay-and-deliver custody:** Phlux briefly holds user funds. Mitigations: caps, upfront settlement, automatic refunds, and an HCS audit log. A failure between settle and refund needs a retry queue.

## Reproduce

```bash
cd spikes/wp-26-x402
npm ci
npm run facilitators            # GET /supported on all 4 facilitators -> out/facilitators.json
npm test                        # Hedera-only 402 from config, config-only Base, agent card, payer==owner gating (stubbed facilitators, offline)
npm run typecheck               # includes src/client.example.ts
npm run server                  # testnet mode, live facilitators, on :4021
curl -si 'localhost:4021/v1/quote?asset=GOOGL&side=buy&notionalUsd=100'   # 402 + PAYMENT-REQUIRED header
curl -s localhost:4021/.well-known/agent.json
# env: PHLUX_X402_MODE=mainnet (Hedera mainnet), PHLUX_HEDERA_PAYTO=0.0.x, PHLUX_HBAR_USD=0.25
```

No payments were made. Testnet payment needs funded testnet keys, which this session doesn't have.
