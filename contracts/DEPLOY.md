# Deploying Phlux contracts (WP-09)

The builder runs these steps with their own key. Deploy order: **Base → Robinhood Chain → Arbitrum One**.
**Ethereum is skipped for now** (builder decision, WP-38): it stays a quote-only venue for comparison; `ChainConfigs`
keeps its config so it can be added later without a code change.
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
For comparison, the dry runs estimated ~0.00015 ETH on Robinhood Chain, ~0.00003 ETH on Arbitrum (step 6) and
**~0.07 ETH on Ethereum** (20 gwei), which is one more reason Ethereum is skipped for now.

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

## 6. Other chains: Robinhood Chain, then Arbitrum One

Repeat steps 2–5 per chain with the same `ADMIN` and the same commit, recording `deployments/<chain>.json` in the
same shape. Step 1's dry run must print the **same factory address** as on Base. `ChainConfigs.get` reverts on any
chain it does not know.

| Order | Chain | `--rpc-url` | Cash token | Stock tokens in the default list |
|---|---|---|---|---|
| 1 | Base (8453) | `https://base-rpc.publicnode.com` | USDC | GOOGLc, AAPLc, NVDAc, TSLAc |
| 2 | Robinhood Chain (4663) | `https://rpc.mainnet.chain.robinhood.com` | USDG | Robinhood + bridged Ondo GOOGL/AAPL/NVDA/TSLA |
| 3 | Arbitrum One (42161) | `https://arb1.arbitrum.io/rpc` | USDC | none (cash/vault chain, see below) |
| – | Ethereum (1) | skipped for now | USDC | Ondo GOOGLon/AAPLon/NVDAon/TSLAon |

### Arbitrum One (42161)

Arbitrum holds vault cash (native USDC) and moves it over CCTP to Base or Ethereum; it does not trade stocks. The WP-38
spike (`spikes/wp-38-arbitrum` on `main`) found no Uniswap route for any xStocks/Ondo/Backed GOOGL/AAPL/NVDA/TSLA token on 42161,
so the default token list is just USDC. Targets: Universal Router v2.1.2 (what the Trading API returns on 42161) and
v2, Permit2, the LI.FI diamond and CCTP `TokenMessengerV2`.

The WP-38 environment could not reach any Arbitrum RPC, so **check the addresses have code before broadcasting**
(each should print a non-zero size):

```sh
for a in 0xaf88d065e77c8cC2239327C5EDb3A432268e5831 0x2d01411773c8C24805306E89A41F7855C3c4Fe65 \
         0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3 0x000000000022D473030F116dDEE9F6B43aC78BA3 \
         0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE 0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d \
         0x4e59b44847b379578588920cA78FbF26c0B4956C; do cast codesize $a --rpc-url https://arb1.arbitrum.io/rpc; done
forge script script/Deploy.s.sol --rpc-url https://arb1.arbitrum.io/rpc --sender $ADMIN   # dry run, sends nothing
```

**Expected cost on Arbitrum** (forge dry run on 2026-12-05 against a local `anvil --chain-id 42161`, because the
public Arbitrum RPC was blocked; the factory address matched Base's for the same `ADMIN`):

| Step | Gas (forge estimate) | ETH at 0.01 gwei | USD (ETH ≈ $3,500) |
|---|---|---|---|
| Deploy factory + `setChainConfig` | ~2.84M | ~0.000028 | **~$0.10** |
| `createVault` (per user) | ~2.20M | ~0.000022 | **~$0.08** |

Arbitrum adds its L1 data cost as extra gas units, mostly for the factory bytecode, so expect the real numbers up to
~2× these. Fund `ADMIN` with ~0.001 ETH on Arbitrum. Verify on Arbiscan with `--chain arbitrum` (the Etherscan v2 key
covers it).

## Notes

- Coinbase B20 stock tokens (GOOGLc etc.) are Base precompiles, which forge's local EVM can't execute, so the fork
  test swaps USDC→WETH instead. The Permit2 → Universal Router → balance-check path in the vault is the same.
- Universal Router v2.1.2 (what the Uniswap Trading API returns) takes a sixth field in its V3 swap input; see
  `_v3Swap` in the fork test. Agent calldata comes from the API, so this only matters for hand-built calldata.
- WETH is not in the default token list. Owners can add tokens to their own vault (`setAllowedToken`), and the admin
  can re-run `Deploy.s.sol` after editing `ChainConfigs.sol` (this only affects vaults created afterwards).
