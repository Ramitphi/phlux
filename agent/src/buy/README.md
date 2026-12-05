# One-click buy (WP-43)

The user connects a wallet, picks a trade and clicks **Buy**. They sign **once** and pay **no gas**. Everything else runs on the server.

```
POST /v1/buy { asset, side:'buy', notionalUsd, chain?: 'base'|'robinhood' (default base), handle?, permit?, auth?, dryRun? }
GET  /v1/buy/status   (free, no secrets)
GET  /v1/accounts/:owner  → now also returns `agent` (the permit spender)
```

## The one signature

- **`permit`**: an EIP-2612 permit on the chain’s cash token, `{ token, owner, spender: agent, value, nonce, deadline, signature }` (the same shape as web PR #60; `value`, `nonce` and `deadline` are decimal strings, `signature` is 65-byte hex, split into v/r/s for `USDC.permit`). `token` must be the chain’s cash token and `nonce` must equal the current on-chain nonce (`401 permit_wrong_token` / `permit_stale_nonce`). The server checks it off-chain with viem `verifyTypedData`. It reads the token's EIP-712 domain (`name()`, `version()`) from the contract, caches it per chain, and reads the current `nonces(owner)`. The owner is the permit signer. Base USDC (FiatTokenV2_2) supports permit. Robinhood's USDG has not been checked; if it has no domain, the request gets `401 permit_no_permit_token`.
- **`auth`**: an OwnerAuth for action `intent`. Use it when the vault already holds enough cash.
- Neither one gives `401 unauthorized`.

## Steps (`src/buy/index.ts`)

Every step returns `{ status: done|sent|skipped|dry-run|error, message?, txHash?, txUrl? }`. The flow stops at the first hard failure (vault or fund). ENS is never a hard failure.

| Step  | What                                                                                                                                                                                                                                                            | Signer                                | Gate                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| vault | If `predictVault(owner)` has no code on `chain`, call `factory.createVault(owner, agent)`. The factory allows the owner or the admin.                                                                                                                             | `FACTORY_ADMIN_PRIVATE_KEY`           | `VAULTS_LIVE=true`                                |
| ens   | Register `<handle>.phluxtrade.eth`. The default handle is `p` + the first 8 hex of the owner address. Records: base/robinhood/arbitrum → vault, ethereum → owner. Already the owner's name → `done`; taken → `skipped`. Gas guard: 1 per owner per day and `ENS_MAX_REGISTRATIONS_PER_DAY` (in memory). | `AGENT_PRIVATE_KEY` (Ethereum mainnet) | `ENS_REGISTER_LIVE=true`                          |
| fund  | If vault cash < notional: `permit(...)` (skipped when the allowance already covers it), then `transferFrom(owner, vault, shortfall)`. Without a permit, a shortfall is a hard error.                                                                               | `AGENT_PRIVATE_KEY`                   | `EXECUTE_LIVE=true`, and the vault must be deployed |
| trade | `quotePipeline` (decision, reasons; HCS log as today) → the WP-17 executor on the row for `chain`. Runs only when the decision is `execute` and the vault exists.                                                                                                  | `AGENT_PRIVATE_KEY`                   | `dryRun:false` in the body **and** `EXECUTE_LIVE=true` |

Response: `{ owner, vault, chain, steps: { vault, ens, fund, trade }, decision, reasons }`.

## Env vars (agent)

| Var                             | Default   | Notes                                                                                                  |
| ------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `AGENT_PRIVATE_KEY`             | —         | Agent key: permit spender, ENS registrar, trader. Accepted with or without `0x`.                       |
| `FACTORY_ADMIN_PRIVATE_KEY`     | —         | Factory admin (`0x9f90…f967`) for `createVault`. Accepted with or without `0x`. `GET /v1/buy/status` shows whether it matches `factory.admin()` on Base. |
| `VAULTS_LIVE`                   | off       | `true` = send `createVault`.                                                                          |
| `ENS_REGISTER_LIVE`             | off       | `true` = register names on mainnet.                                                                    |
| `EXECUTE_LIVE`                  | off       | `true` = send the funding txs and allow live trades (the trade also needs `dryRun:false`).             |
| `ENS_MAX_REGISTRATIONS_PER_DAY` | `10`      | Global daily ENS cap.                                                                                 |
| `PUBLIC_BASE_URL`               | (request) | ENS card/endpoint URLs. Unset → `x-forwarded-proto` + host.                                             |

Gas is paid by the agent and admin keys: about $0.15 for a first buy on Base, plus about $0.75 for the ENS name on mainnet. Check the balances with `GET /v1/buy/status`. It never returns key material, and a malformed key shows as `configured: true, error: 'invalid_key'`.

## Trade-offs

- The ENS limiter and the OwnerAuth nonce store are in memory, per instance. A shared store (KV/Redis) is a follow-up.
- The permit nonce is read when the permit is verified. If the owner sends another permit in between, the funding call reverts and the fund step returns `error`.
