# One-click buy (WP-43)

The user connects a wallet, picks a trade and clicks **Buy**. They sign **once** and pay **no gas**. Everything else runs on the server.

```
POST /v1/buy { asset, side:'buy', notionalUsd, chain?: 'base'|'robinhood' (default base), handle?, authorization?, permit?, auth?, dryRun? }
GET  /v1/buy/status   (free, no secrets; `funding: ['eip3009','permit']`)
GET  /v1/accounts/:owner  → now also returns `agent` (the permit spender)
```

## The one signature

- **`authorization`** (preferred, WP-52): an EIP-3009 `TransferWithAuthorization` on `chain`'s cash token (Base USDC, Robinhood USDG, Arbitrum USDC for funding; domains in `domains.ts`): "move `value` from me **to my vault**". Shape: `{ chainId?, token, from, to, value, validAfter, validBefore, nonce, signature }`, with hex addresses, decimal-string `value`/`validAfter`/`validBefore`, a 0x 32-byte `nonce`, and a 65-byte `signature` (or `v, r, s`). EIP-712 domains: base `{ 'USD Coin', '2', 8453, USDC }`, robinhood `{ 'Global Dollar', '1', 4663, USDG }`, arbitrum `{ 'USD Coin', '2', 42161, USDC }`. `chainId` (if sent) must be `chain`'s id (`400 authorization_wrong_chain`: cross-chain funding needs a bridge and is out of scope), and `token` must be `chain`'s cash token. The vault, balance/nonce reads and the submit all happen on `chain`; with `EXECUTE_LIVE` on, an agent with ~0 native gas there gives `503 agent_no_gas` before anything is sent (`/status` shows `agentRobinhoodEth` too). The owner is `from` (the signature must recover to it: `401 authorization_bad_signature`; another token gives `400 authorization_wrong_token`). The agent never gets an allowance: it just submits `transferWithAuthorization(...)` and the cash lands directly in the vault contract. Checks run before any on-chain write, all `400`: `wrong_recipient` (`to` ≠ the owner's predicted vault), `authorization_expired` (`validBefore` ≤ now + 60 s or `validAfter` > now), `authorization_used` (`authorizationState(from, nonce)`), `authorization_too_small` (`value` < notional − vault USDC), `insufficient_funds` (wallet < `value`). If both `authorization` and `permit` are sent, `authorization` wins.
- **`permit`** (legacy, Base only, still accepted): an EIP-2612 permit on the chain’s cash token, in the web’s shape (web PR #60): `{ token?, owner, spender: agent, value, nonce?, deadline, signature }`, where `value`, `nonce` and `deadline` are decimal strings and `signature` is 65-byte hex. Split `v, r, s` is also accepted in place of `signature`. The server checks the permit off-chain with viem `verifyTypedData`, reading the token’s EIP-712 domain (`name()`, `version()`) from the contract (cached per chain) and the current `nonces(owner)`. If `token` is present it must be the chain’s cash token (`400 permit_wrong_token`). If `nonce` is present it must equal the on-chain nonce (`400 permit_nonce_mismatch`). The owner is the permit signer. Base USDC (FiatTokenV2_2) supports permit; Robinhood’s USDG has not been checked (`401 permit_no_permit_token` if it has no domain).
- **`auth`**: an OwnerAuth for action `intent`. Use it when the vault already holds enough cash.
- Neither one gives `401 unauthorized`.

## Steps (`src/buy/index.ts`)

**Preflight first (WP-49).** Before any on-chain write, `oneClickBuy` runs `quotePipeline` (the HCS decision log happens here, once). If the decision isn't `execute` or there's no live quote row on `chain`, it returns 200 with every step `skipped` (for example “market closed: nothing was moved”), plus `decision` and the pipeline `reasons`. Then the funds check runs: with a permit, owner wallet USDC + vault cash must cover the notional and the permit value must cover the shortfall; with an OwnerAuth, the vault must already hold it. Otherwise it returns `400 insufficient_funds` / `400 permit_too_small` before `createVault` or ENS spend any gas. An unreadable balance gives `503 funds_unreadable`.

Every step returns `{ status: done|sent|skipped|dry-run|error, message?, txHash?, txUrl? }`. The flow stops at the first hard failure (vault or fund). ENS is never a hard failure.

| Step  | What                                                                                                                                                                                                                                                            | Signer                                | Gate                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
> **Live switches are ON by default** (builder decision, WP-45). Set `VAULTS_LIVE`, `ENS_REGISTER_LIVE` or `EXECUTE_LIVE` to `false` to turn that action off; the gate column below names the switch.

| vault | If `predictVault(owner)` has no code on `chain`, call `factory.createVault(owner, agent)`. The factory allows the owner or the admin.                                                                                                                             | `FACTORY_ADMIN_PRIVATE_KEY`           | `VAULTS_LIVE=true`                                |
| ens   | One name per owner: if the owner already has one (`findNameByOwner`, resolver logs), → `done` with that name and `handle` is ignored. Else register `<handle>.phluxtrade.eth`. The default handle is `p` + the first 8 hex of the owner address. Records: base/robinhood/arbitrum → vault, ethereum → owner. Already the owner's name → `done`; taken → `skipped`. Gas guard: 1 per owner per day and `ENS_MAX_REGISTRATIONS_PER_DAY` (in memory). | `AGENT_PRIVATE_KEY` (Ethereum mainnet) | `ENS_REGISTER_LIVE=true`                          |
| fund  | If vault cash < notional: with `authorization`, one `transferWithAuthorization(from, vault, value, …, v, r, s)` (moves exactly `value`). With `permit`: `permit(...)` (skipped when the allowance already covers it), then `transferFrom(owner, vault, shortfall)`. Without a permit, a shortfall is a hard error.                                                                               | `AGENT_PRIVATE_KEY`                   | `EXECUTE_LIVE=true`, and the vault must be deployed |
| trade | The WP-17 executor on the preflight's row for `chain` (it re-quotes for the vault). Runs only when the vault exists; the preflight already required `execute`.                                                                                                  | `AGENT_PRIVATE_KEY`                   | `EXECUTE_LIVE=true` (`dryRun` defaults to `!EXECUTE_LIVE`, so the server switch decides; `dryRun:true` still simulates) |

Response: `{ owner, vault, chain, steps: { vault, ens, fund, trade }, decision, reasons }`.

## Env vars (agent)

| Var                             | Default   | Notes                                                                                                  |
| ------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `AGENT_PRIVATE_KEY`             | —         | Agent key: permit spender, ENS registrar, trader. Accepted with or without `0x`.                       |
| `FACTORY_ADMIN_PRIVATE_KEY`     | —         | Factory admin (`0x9f90…f967`) for `createVault`. Accepted with or without `0x`. `GET /v1/buy/status` shows whether it matches `factory.admin()` on Base. |
| `VAULTS_LIVE`                   | off       | `true` = send `createVault`.                                                                          |
| `VAULTS_MAX_PER_DAY`            | `20`      | Gas drain guard: `createVault` calls per day (in memory). Over the cap → vault `skipped`, “daily vault limit reached, try tomorrow”. |
| `ENS_REGISTER_LIVE`             | off       | `true` = register names on mainnet.                                                                    |
| `EXECUTE_LIVE`                  | off       | `true` = send the funding txs and allow live trades (the trade also needs `dryRun:false`).             |
| `ENS_MAX_REGISTRATIONS_PER_DAY` | `10`      | Global daily ENS cap.                                                                                 |
| `PUBLIC_BASE_URL`               | (request) | ENS card/endpoint URLs. Unset → `x-forwarded-proto` + host.                                             |

Gas is paid by the agent and admin keys: about $0.15 for a first buy on Base, plus about $0.75 for the ENS name on mainnet. Check the balances with `GET /v1/buy/status`. It never returns key material, and a malformed key shows as `configured: true, error: 'invalid_key'`.

## Trade-offs

- The ENS limiter and the OwnerAuth nonce store are in memory, per instance. A shared store (KV/Redis) is a follow-up.
- EIP-3009 moves exactly the signed `value` (≥ the shortfall), so the web should sign for the shortfall. A failed `createVault` never submits the authorization; it stays unused, and the user can retry with it until `validBefore`.
- The permit nonce is read when the permit is verified. If the owner sends another permit in between, the funding call reverts and the fund step returns `error`.
