# accounts (WP-36)

One account model, two front doors. A website user and an AI agent paying via x402 both get the same thing: a `PhluxVault` (owner = their wallet; Phlux = trade-only agent key), an optional ENS name `<handle>.phluxtrade.eth`, the same policy limits and the same decision log.

| Function | Does |
|---|---|
| `resolveOwner(auth, action)` | **web**: verify the EIP-191 `OwnerAuth` (message below, 5-min validity, single-use nonce). **x402**: on an EVM rail (`eip155:*`, the primary path, most agents only have an EVM wallet) the payer address is the owner; on Hedera (`hedera:*`) the payer `0.0.x` → its mirror `evm_address` (ECDSA accounts; the same key controls that address on every EVM chain). Any other rail, or no alias (ED25519), needs an `OwnerAuth` in the body, which then names the owner. |
| `accountFor(owner)` | `{ owner, vault, deployed: {base, robinhood, arbitrum}, ens? }`. `vault` = `predictVault(owner)`: offline CREATE2 if `VAULT_INIT_CODE_HASH` is set, else `eth_call` on the factory. |
| `openAccount(owner, {handle?, chains?})` | per chain without a vault: an **unsigned** `createVault(owner, agent)` tx `{chain, chainId, from: owner, to: factory, data, value: '0'}` with status `sign`, for the owner to sign and send (chains that have the vault are `exists`). The factory only accepts `msg.sender` = owner or its admin, so Phlux never broadcasts it. Human wallets and x402 agent wallets sign the same tx. Plus `ens` when `handle` is given: `<handle>.phluxtrade.eth` is **registered live** with the agent key when `ENS_REGISTER_LIVE=true` (base/robinhood/arbitrum → vault, ethereum → owner; rate limited by `src/ens/limits.ts`), else a dry-run record set. `ens.status` is `sent`, `dry-run`, `taken`, `limited` or `error`. An ENS failure never fails the call. See `src/ens/SETUP.md`. |
| `tradeIntent(owner, intent, execute)` | `{text}` (planner parse) or `{asset, side, notionalUsd}` → quote pipeline with `vault` = the owner's vault (so the cash-move cost is real) → policy → `execute` only when the decision is `execute` (passes `dryRun`, default true). `ExecuteFn` is injected; the route wires `executeTrade` from `src/executor`. |

## OwnerAuth message

```
Phlux account
action: open|intent
owner: 0x<checksummed>
timestamp: <ISO 8601, within 5 minutes>
nonce: <8-64 chars of A-Z a-z 0-9>
```
`authMessage({action, owner, timestamp, nonce})` builds it. Sign it with `personal_sign`.

## Environment

| Var | Default | Meaning |
|---|---|---|
| `VAULT_FACTORY_ADDRESS` | `0x29280D2DB68C4Ed9087C1f5DA64876c030A01199` | PhluxVaultFactory (live, same address on Base, Arbitrum and Robinhood). |
| `VAULT_INIT_CODE_HASH` | unset | `keccak256(PhluxVault.creationCode)`; enables offline prediction (no RPC). |
| `PHLUX_AGENT_ADDRESS` | address of `AGENT_PRIVATE_KEY` | Trade-only agent key written into new vaults. Neither set → plans are `not-configured` and the response carries a warning. |
| `ACCOUNT_OPEN_PRICE_USD` | `0.10` | x402 price of `POST /v1/accounts`. |
| `HEDERA_NETWORK` | `mainnet` | Mirror node used to resolve payer EVM aliases. |

The nonce store is in memory (per instance). That is enough for a 5-minute window on one instance; a shared store is a follow-up for multi-instance deploys.
