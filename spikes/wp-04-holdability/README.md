# Spike WP-04: can a smart-contract vault hold issuer stock tokens?

**Question.** PhluxVault keeps each user's stock tokens in a per-user contract that receives them from DEX routers and sends them back out. If an issuer allows transfers only to allowlisted/KYC'd addresses, that design breaks. This spike checks each token.

**Answer (2026-12-04).** Yes, for every official token tested. None of them uses an allowlist or KYC gate for secondary transfers, and none treats contracts differently from EOAs. All of them have a **blocklist plus pause**, and some let the issuer burn or seize from any address. So the vault works, but it is exposed to issuer action like any other holder.

## Results

Fork tests on mainnet state. Each step only passes if the receiver's balance actually goes up by the amount sent.

| Token | Chain | Address | Restrictions found | (a) holder→EOA | (b) holder→contract | (c) contract→EOA | (d) approve + `transferFrom` | Verdict |
|---|---|---|---|---|---|---|---|---|
| GOOGLon (Ondo) | Ethereum | `0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc` | blocklist + Chainalysis sanctions oracle on from/to/operator; per-token pause; burn role | ✅ | ✅ | ✅ | ✅ | **OK** |
| AAPLon (Ondo) | Ethereum | `0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c` | same beacon and compliance as GOOGLon | ✅ | ✅ | ✅ | ✅ | **OK** |
| GOOGLon (Ondo) | BNB Chain | `0x091fc7778e6932d4009b087b191d1ee3bac5729a` | same GMToken interface (compliance + pause manager); source not reviewed | ✅ | ✅ | ✅ | ✅ | **OK** |
| GOOGLc (Coinbase, B20) | Base | `0xb2000000000000000000002D0BA3164cc74f58B7` | PolicyRegistry policy 5 on sender/receiver/executor (acts as a blocklist); seize policy; granular pause | ✅ | ✅ | ✅ | ✅ | **OK** |
| GOOGL (Robinhood) | Robinhood Chain | `0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3` | `isBlocked` on from/to/operator; pause; `adminBurn` | ✅ | ✅ | ✅ | ✅ | **OK** |
| GOOGLon (bridged Ondo)? | Robinhood Chain | `0x3381a810a40cea0b7f145e341aa53a296ed4093b` | none (plain OZ ERC-20) | – | – | ✅ | ✅ | **unknown**: unverified address |

(d) covers both the router-pulls-to-itself case and the pull-to-a-third-address case. Machine-readable results: [`out/holdability.json`](out/holdability.json). Raw per-run output: `out/raw/*.json`.

Funding: every official token was funded by impersonating a **real holder** (`vm.prank`), so no `deal`. The only exception is the unverified Robinhood Chain GOOGLon, which had no recent holders. It was funded with `deal`, a direct storage write that skips any transfer hook, so (a) and (b) were not run for it.

## Static review: the restriction code

### Ondo Global Markets (`GMToken`, Ethereum; BNB uses the same interface)
Verified impl `GMToken` [`0xebBcb2cE…2250`](https://eth.blockscout.com/address/0xebBcb2cEE51c2FeE4062c9C1270dcb98B0b22250?tab=contract), behind a BeaconProxy:
```solidity
function _beforeTokenTransfer(address from, address to, uint256 amount) internal override {
    super._beforeTokenTransfer(from, to, amount);
    _checkTokenIsPaused();
    if (from != msg.sender && to != msg.sender) {
      _checkIsCompliant(msg.sender);   // operator (router / Permit2) is checked too
    }
    if (from != address(0)) { _checkIsCompliant(from); }
    if (to != address(0))   { _checkIsCompliant(to); }
}
```
`_checkIsCompliant` calls `compliance.checkIsCompliant(account)` (`0x54a8…0318`). The `-vvvv` trace shows that this checks Ondo's **Blocklist** `0xd8c8…B0a8` (`isBlocked`, listed on [docs.ondo.finance/addresses](https://docs.ondo.finance/addresses)) and the **Chainalysis sanctions oracle** `0x40C5…C8fb` (`isSanctioned`). There is no allowlist, no `extcodesize` check, no per-address limit and no receiver hook. `CONFIGURER_ROLE` can swap the compliance contract, and `BURNER_ROLE` can `burn(from, amount)` from any address.

### Coinbase stock tokens (B20 on Base)
B20 tokens are **Rust precompiles** in the Base node, so the on-chain code is the 1-byte marker `0xef` ([Base docs](https://docs.base.org/upgrades/beryl/b20)). Restrictions are bound per scope to a PolicyRegistry (`0x8453…0002`) policy ID. On-chain reads for GOOGLc:
```
policyId(keccak("TRANSFER_SENDER_POLICY"))   = 5
policyId(keccak("TRANSFER_RECEIVER_POLICY")) = 5
policyId(keccak("TRANSFER_EXECUTOR_POLICY")) = 5
policyId(keccak("MINT_RECEIVER_POLICY"))     = 5
policyId(keccak("SEIZE_EXEMPT_POLICY"))      = 129
isAuthorized(5, <random fresh address>)      = true   -> blocklist-style, not an allowlist
```
The docs say: "Holding and trading on the secondary market is permissionless. KYC only happens during mint and redeem flows" ([tokenized stocks on Base](https://docs.base.org/base-chain/asset-issuance/tokenized-stocks-on-base)). `approve` is not policy-gated. Permit is ERC-2612 with ECDSA only (no ERC-1271), so **a vault contract cannot sign a permit for itself** and must use a plain `approve`.

### Robinhood stock tokens (Robinhood Chain)
The source can't be read from this session because Blockscout sits behind a Cloudflare challenge. The findings below come from bytecode selectors plus a call trace. Every transfer calls the beacon `0xe10b…1b00` with `paused()`, then `isBlocked(from)`, `isBlocked(to)` and `isBlocked(msg.sender)`, and reverts with `Blocked(address)`. Other functions present: `adminBurn(address,uint256)`, `pause/unpause`, AccessControl roles, and a UI multiplier. There is no allowlist and no contract check.

## Implications for PhluxVault (WP-07)

1. **Use the vault for all four official tokens** (Ondo on ETH/BNB, Coinbase on Base, Robinhood on Robinhood Chain). No fallback to the user's smart wallet is needed for holdability.
2. **Swap targets must not be blocklisted.** Ondo and Robinhood check `msg.sender` on `transferFrom`, and B20 has an executor policy. A router or Permit2 contract that gets blocklisted would break swaps for that token. The agent should treat a `PolicyForbids`, `Blocked(address)` or compliance revert as a venue failure, not retry it.
3. **Approvals:** use `approve(router)` from the vault (FR3 allowlisted targets). Don't rely on `permit` for B20, because the vault can't produce an ECDSA signature.
4. **Issuer risk applies to the vault the same way it applies to an EOA:** pause, blocklist, burn or seize. Document this in the UI and risk section. A paused token should mark the position as "untradeable" in the agent rather than error-loop.
5. **Robinhood Chain Ondo token:** don't enable it until its address is matched to Ondo's official token list (see Follow-ups).

## Reproduce

```bash
# Foundry >= 1.8.4 is required for Base B20 precompiles (1.10.0 used).
cd spikes/wp-04-holdability
./run.sh                      # clones forge-std into lib/ on first run, then runs all six tokens; writes out/raw/<label>.json
# one token:
LABEL=googlc-base TOKEN=0xb2000000000000000000002D0BA3164cc74f58B7 \
WHALE=0x16c70f04c3080a127486cdf5a4c33c066bbf47c3 \
forge test --fork-url https://base-rpc.publicnode.com --hardfork base:Denim -vvvv   # -vvvv shows the compliance calls
```
`WHALE=0x0` falls back to `deal`. Whales were taken from recent `Transfer` logs on 2026-12-04, so pick a new one if a balance has since moved.

## Files
- `src/Holder.sol`: `Holder` (vault stand-in) and `Puller` (router/Permit2 stand-in)
- `test/Holdability.t.sol`: env-driven fork test that records pass/fail and revert data per step
- `run.sh`: every run used for this report
- `out/holdability.json`: results; `out/raw/`: per-run JSON
