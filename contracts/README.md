# Phlux contracts

Standalone Foundry project. `PhluxVault` is a per-user, per-chain vault: the **owner** keeps custody and the
**Phlux agent key** may only trade within onchain limits. See `docs/ARCHITECTURE.md` §2.1 and §5.

```bash
cd contracts
forge build
forge test -vv
forge fmt --check
```

Dependencies are git submodules under `contracts/lib` (`forge-std`, `openzeppelin-contracts` v5.1.0).
Run `git submodule update --init --recursive` after cloning.

## `PhluxVault` API

| Function | Caller | Notes |
|---|---|---|
| `constructor()` | factory | Stores `factory = msg.sender`. No args, so the init code is the same on every chain (CREATE2 same-address, WP-08). |
| `initialize(owner, agent, policy, targets[], tokens[], usdc, permit2)` | factory, once | Sets roles, caps and the chain-specific allowlists. |
| `execute(target, spender, data, tokenIn, amountIn, tokenOut, minOut)` | agent | Swap through an allowlisted target. `nonReentrant`, `whenNotPaused`. |
| `ownerExecute(target, spender, data, tokenIn, amountIn, tokenOut, minOut)` | owner | Owner override for over-limit trades: same checks as `execute` **without** the USDC caps, not counted in the agent's daily bucket. Works while paused. Emits `OwnerExecuted`. |
| `bridgeCash(target, data, amount)` | agent | Send USDC through an allowlisted bridge, within `dailyBridgeCapUsdc`. `nonReentrant`, `whenNotPaused`. |
| `withdraw(token, amount)` | owner | Always pays `owner`. Works while paused. |
| `setPolicy(policy)` / `setAgent(agent)` | owner | `setAgent(address(0))` revokes the agent. |
| `setAllowedTarget(target, bool)` / `setAllowedToken(token, bool)` | owner | Allowlist management. |
| `pause()` / `unpause()` | owner | Kill switch for all agent actions. |
| `currentDay()` | view | UTC day index used for cap accounting. |

`Policy { maxTradeUsdc; dailyCapUsdc; dailyBridgeCapUsdc }` is in base units of the chain's **cash token**.
The `usdc` param of `initialize` is just "the cash token": USDC on most chains, but **USDG on Robinhood
Chain**. Set the caps in that token's decimals.

### `execute` checks, in order
1. Caller is the agent; vault not paused; no reentrancy.
2. `target` is an allowlisted target and `spender` is an allowlisted target or `permit2`; `tokenIn` and `tokenOut` are allowlisted tokens and differ.
3. If `tokenIn == usdc`: `amountIn <= maxTradeUsdc` and today's spend + `amountIn <= dailyCapUsdc`.
4. Approve exactly `amountIn` to `spender`. If `spender == permit2` (Uniswap Universal Router), also call
   `IPermit2.approve(tokenIn, target, amountIn, block.timestamp)`. Call `target`, then reset the Permit2
   allowance and the ERC-20 approval to 0.
5. The vault's `tokenOut` balance must have grown by at least `minOut` (output must land in the vault).
6. Emit `Executed(target, tokenIn, tokenOut, amountIn, amountOut)`.

## Security notes

- **Bridge receiver is not verified onchain (known limitation).** `bridgeCash` cannot decode bridge-specific
  calldata, so a compromised agent could bridge USDC to an address other than the user's vault on the
  destination chain. Mitigations: only allowlisted bridge contracts, a separate and low `dailyBridgeCapUsdc`,
  and the owner kill switch. Bridging uses its own cap; it does not count against `dailyCapUsdc`.

- **Agent key compromise.** The agent can only move funds through allowlisted targets, between allowlisted
  tokens, with `minOut` enforced by balance delta and USDC caps per trade and per day. It cannot withdraw.
  The owner can `pause()` or `setAgent(address(0))` at any time; `withdraw` keeps working while paused.
- **Daily caps use a fixed UTC day bucket** (`block.timestamp / 1 days`), not a sliding 24h window. This is
  cheaper and simpler, but up to 2x a cap can be spent across a day boundary. Size caps with that in mind.
- **Owner override.** `ownerExecute` skips the caps (the owner is approving the trade) but keeps the allowlists,
  approval reset and `minOut`. It is not blocked by `pause()`, which only stops the agent.
- **Caps only apply when `tokenIn == usdc`.** Selling a stock token back to USDC is not capped (it is bounded by
  the allowlists and `minOut`).
- **Spender must be an allowlisted target (or Permit2)** so an approval can never be granted to an arbitrary address.
- **Approvals are exact and reset to 0** after every call, so no standing allowance survives a transaction.
- **Reentrancy.** `execute`, `bridgeCash` and `withdraw` are `nonReentrant`; a malicious router that holds the agent key
  still cannot re-enter (`test_execute_reentrancyBlocked`).
- **Allowlist quality is critical.** An allowlisted target that can be told to send funds elsewhere (e.g. a
  router whose recipient is in calldata) would let the agent drain within caps; `minOut` on the vault balance
  bounds this for swaps because the output must arrive in the vault.
