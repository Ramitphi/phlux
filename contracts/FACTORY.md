# PhluxVaultFactory

`src/PhluxVaultFactory.sol` deploys one `PhluxVault` per owner. **A user's vault has the same address on
Ethereum (1), Base (8453) and Robinhood Chain (4663)**, so the UI and ENS can publish a single address.

## How the address stays the same

1. **Factory:** deployed through the canonical deterministic deployer
   [`0x4e59b44847b379578588920cA78FbF26c0B4956C`](https://github.com/Arachnid/deterministic-deployment-proxy)
   with `salt = keccak256("phlux.vault.factory.v1")` and identical init code (the factory bytecode plus
   `abi.encode(admin)`). The same `admin` must be used on every chain.
2. **Vault:** `createVault` uses CREATE2 from the factory with `salt = keccak256(abi.encode(owner))` and
   `PhluxVault`'s argument-less creation code. The vault address depends only on `(factory, owner)`.
3. Bytecode must be identical across chains. `foundry.toml` pins `solc 0.8.24`, `evm_version = cancun`,
   the optimizer settings, and `bytecode_hash = "none"`/`cbor_metadata = false`. **Any change to
   `PhluxVault.sol` changes both the vault and the factory addresses**, so deploy only from one commit.

Everything chain-specific is in the factory's per-chain config and passed to `PhluxVault.initialize` in the
same transaction as deployment, so nobody can front-run initialization.

## API

| Function | Access | Notes |
|---|---|---|
| `createVault(owner, agent)` | owner or admin | CREATE2 + `initialize` from the current config; emits `VaultCreated(owner, vault)`; reverts `VaultExists` if already created, `ConfigNotSet` before the config is set |
| `predictVault(owner)` | view | Address on any chain where the factory is deployed |
| `vaultOf(owner)` | view | Vault deployed on this chain, or `0` |
| `chainConfig()` | view | Current `ChainConfig` |
| `setChainConfig(config)` | admin | Replaces the config; only affects vaults created afterwards |
| `transferAdmin(newAdmin)` | admin | One-step transfer |

`ChainConfig`: `targets` (routers, Permit2, bridges), `tokens` (cash + stock tokens), `cashToken`
(USDC on Ethereum/Base, **USDG on Robinhood Chain**), `permit2`, `defaultPolicy`
(`maxTradeUsdc`, `dailyCapUsdc`, `dailyBridgeCapUsdc`, in cash-token units).

`createVault` is restricted to the owner or the admin. Otherwise anyone could create a user's vault with
an agent of their choosing.

## Deploy (stub)

```sh
FACTORY_ADMIN=0x... forge script script/DeployFactory.s.sol   # prints the address, never broadcasts
```

Broadcasting and per-chain config values (from `config/chains.ts` / `config/assets.ts`) are WP-09.
