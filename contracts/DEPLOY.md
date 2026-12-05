# Deploying Phlux contracts (WP-09)

The builder runs these steps with their own key. **Base first**, then Robinhood Chain, then (optionally) Ethereum.
The factory address, and so every user's vault address, is the same on every chain **only if** you deploy from
the same commit with the same `ADMIN` (see `FACTORY.md`).

| File | What it does |
|---|---|
| `script/Deploy.s.sol` | Deploys `PhluxVaultFactory` through the deterministic deployer `0x4e59…956C` (salt `keccak256("phlux.vault.factory.v1")`), then `setChainConfig` for the current chain. Idempotent: if the factory exists, it only re-sets the config. |
| `script/ChainConfigs.sol` | Per-chain config with a source URL for every address: cash token, Permit2, Universal Router(s), LI.FI diamond, CCTP v2, stock tokens. Default policy: $100/trade, $500/day, $0 bridging. |
| `script/CreateVault.s.sol` | `createVault(OWNER, AGENT)`; prints the vault address. |
| `script/PredictVault.s.sol` | Prints `predictVault(OWNER)`. Works offline from `ADMIN` alone. |
| `test/fork/DeployBase.fork.t.sol` | Base fork: deploy, configure, create a vault, agent swap USDC→WETH via the real Universal Router. |

## 0. Setup

```sh
cd contracts
git submodule update --init --recursive
forge build
export ADMIN=0xYourAdminAddress           # same on every chain, forever (it is baked into the factory address)
export BASE_RPC_URL=https://base-rpc.publicnode.com   # mainnet.base.org works too but is flaky for forks
```

Store the key in Foundry's keystore rather than in env/shell history:
`cast wallet import phlux-admin --interactive` (then use `--account phlux-admin`). `PRIVATE_KEY=0x…` is also
supported; the scripts revert if it is not `ADMIN`'s key.

## 1. Check before spending anything

```sh
forge test                                              # unit tests (fork tests are skipped)
FORK_TESTS=true forge test --match-path 'test/fork/*' -vv   # 5 Base fork tests, expect all PASS
forge script script/PredictVault.s.sol                  # with OWNER=0x… set: your vault address, no RPC needed
forge script script/Deploy.s.sol --rpc-url $BASE_RPC_URL --sender $ADMIN   # dry run, sends nothing
```

The dry run prints `factory 0x…`. Write it down: it must be the same on every chain.

## 2. Deploy on Base (8453)

```sh
forge script script/Deploy.s.sol --rpc-url $BASE_RPC_URL --account phlux-admin --sender $ADMIN --broadcast
```

Two transactions: the factory deployment (call to `0x4e59…956C`) and `setChainConfig`.

**Expected cost on Base** (forge dry run on 2026-12-05, gas price 0.016 gwei):

| Step | Gas | ETH | USD (ETH ≈ $3,500) |
|---|---|---|---|
| Deploy factory + `setChainConfig` | ~3.47M | ~0.000056 | **~$0.20** |
| `createVault` (per user) | ~1.80M | ~0.000029 | **~$0.10** |
| Agent `execute` (USDC→WETH via UR) | ~0.24M | ~0.000004 | ~$0.01 |

Add a cent or two of L1 data fee per transaction. Fund `ADMIN` with ~0.001 ETH on Base and you have plenty of margin.
For comparison, the dry runs estimated ~0.00015 ETH on Robinhood Chain and **~0.07 ETH on Ethereum** (20 gwei),
so do Ethereum last and only if it is needed for the demo.

## 3. Verify on Basescan

Get an Etherscan API key (the v2 key covers Basescan) and run:

```sh
export ETHERSCAN_API_KEY=…
FACTORY=0x…   # from step 2
forge verify-contract $FACTORY src/PhluxVaultFactory.sol:PhluxVaultFactory --chain base --watch \
  --constructor-args $(cast abi-encode "constructor(address)" $ADMIN)
# a vault (no constructor args; deployed by the factory):
forge verify-contract $VAULT src/PhluxVault.sol:PhluxVault --chain base --watch
```

Then check on `https://basescan.org/address/$FACTORY#readContract`: `admin()` is `ADMIN`, and `chainConfig()` shows
USDC `0x8335…2913`, Permit2 `0x0000…8BA3` and policy `(100000000, 500000000, 0)`.

## 4. Create a vault

```sh
export FACTORY=0x… OWNER=0xUserEOA AGENT=0xAgentKey
forge script script/CreateVault.s.sol --rpc-url $BASE_RPC_URL --sender $OWNER                      # dry run
forge script script/CreateVault.s.sol --rpc-url $BASE_RPC_URL --account phlux-admin --sender $ADMIN --broadcast
```

The sender must be `OWNER` or `ADMIN`. The printed `vault` must equal `predicted`.

## 5. Record addresses in `deployments/base.json`

The broadcast log has every hash and address. Fill in the template:

```sh
jq '[.transactions[] | {hash, contractName, to: .transaction.to}]' broadcast/Deploy.s.sol/8453/run-latest.json
jq --arg c "$(git rev-parse HEAD)" --arg a $ADMIN --arg f $FACTORY \
   --arg ft 0x…deployTxHash --arg ct 0x…configTxHash --arg t "$(date -u +%FT%TZ)" \
   '.commit=$c | .admin=$a | .factory=$f | .factoryTx=$ft | .configTx=$ct | .deployedAt=$t' \
   deployments/base.json > /tmp/base.json && mv /tmp/base.json deployments/base.json
# per vault: jq --arg o $OWNER --arg v $VAULT '.vaults[$o]=$v' …
```

Commit it in a small PR (`chore(contracts): record Base deployment`). Copy the factory address into
`config/` (orchestrator's call) so the agent and web app read it from there.

## 6. Other chains

Repeat steps 2–5 with `--rpc-url https://rpc.mainnet.chain.robinhood.com` (4663, cash token USDG) and later
Ethereum, recording `deployments/robinhood.json` / `deployments/ethereum.json` in the same shape. Same `ADMIN`,
same commit. Step 1's dry run must print the same factory address. `ChainConfigs.get` reverts on any other chain.

## Notes

- Coinbase B20 stock tokens (GOOGLc etc.) are Base precompiles, which forge's local EVM can't execute, so the fork
  test swaps USDC→WETH instead. The Permit2 → Universal Router → balance-check path in the vault is the same.
- Universal Router v2.1.2 (what the Uniswap Trading API returns) takes a sixth field in its V3 swap input; see
  `_v3Swap` in the fork test. Agent calldata comes from the API, so this only matters for hand-built calldata.
- WETH is not in the default token list. Owners can add tokens to their own vault (`setAllowedToken`), and the admin
  can re-run `Deploy.s.sol` after editing `ChainConfigs.sol` (this only affects vaults created afterwards).
