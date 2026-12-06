# payments

x402 paywall (`paid()` in `middleware.ts`) driven by the rail list in `options.ts`. A 402 offers
**every enabled rail**; the payer picks any one of them.

| Rail | Network (CAIP-2) | Facilitator | On when |
|---|---|---|---|
| Hedera USDC | `hedera:mainnet` / `hedera:testnet` | Blocky402 (no key) | `X402_PAYTO_HEDERA_ACCOUNT`, else the agent's `HEDERA_ACCOUNT_ID` |
| Hedera HBAR | same | Blocky402 | same |
| Base USDC | `eip155:8453` | Coinbase CDP (`https://api.cdp.coinbase.com/platform/v2/x402`) | `CDP_API_KEY_ID` + `CDP_API_KEY_SECRET` + `X402_PAYTO_EVM_ADDRESS` set |
| Base Sepolia USDC (testnet) | `eip155:84532` | `https://x402.org/facilitator` (no key) | `HEDERA_NETWORK=testnet` + `X402_PAYTO_EVM_ADDRESS` |

If no rail has a receive address, paid routes answer `503 payments_not_configured`.

## Handler context

```ts
app.get('/x', paid({ priceUsd: 0.01 }), (c) => {
  c.get('payer');        // '0.0.1234' (Hedera) or '0xabc…' (EVM)
  c.get('payerNetwork'); // 'hedera:mainnet' | 'eip155:8453' | …
});
```

## Enable EVM payments on Vercel (agent project, Production)

| Variable | Value |
|---|---|
| `X402_PAYTO_EVM_ADDRESS` | your EVM receive address (`0x…`, 40 hex). Receives USDC on Base. |
| `CDP_API_KEY_ID` | CDP Secret API key id (portal.cdp.coinbase.com → API keys) |
| `CDP_API_KEY_SECRET` | that key's secret: the Ed25519 base64 string, or a legacy EC PEM (`\n` escapes are fine) |
| `X402_EVM_NETWORKS` | optional, comma list of CAIP-2 ids; default `eip155:8453` (mainnet) / `eip155:84532` (testnet) |

Redeploy after setting them (options are read at boot). `GET /.well-known/agent.json` then lists the
Base rail. The CDP JWT (EdDSA or ES256, 2-minute expiry, one per facilitator call) is signed in
`cdp.ts` with `node:crypto`; no Coinbase SDK is needed.

## Add another EVM chain (Polygon, Arbitrum, …)

1. Confirm a facilitator advertises it: `GET <facilitator>/supported` must list
   `{ scheme: "exact", network: "eip155:<id>" }`. (Blocky402's hosted mainnet only serves Hedera.)
2. Add a row to `EVM_FACILITATORS` in `options.ts`: `'eip155:137': { name: 'polygon-mainnet', url, auth? }`.
   USDC address and EIP-712 domain come from `@x402/evm`'s default-asset table, which already
   covers Polygon (`137`) and Arbitrum (`42161`).
3. Set `X402_EVM_NETWORKS=eip155:8453,eip155:137` on Vercel. Payments to every EVM rail go to
   `X402_PAYTO_EVM_ADDRESS`.

A network listed in `X402_EVM_NETWORKS` without a row in `EVM_FACILITATORS` stays disabled.
