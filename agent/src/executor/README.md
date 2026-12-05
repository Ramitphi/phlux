# executor (WP-17)

`executeTrade(req, deps?)` turns a ranked winner into a `PhluxVault.execute(...)` call on one EVM chain.
It runs as a **dry run by default**.

1. **Vault checks.** Code exists at `vault` on the chain, and `vault.usdc()` matches the chain's cash token in `@phlux/config`.
2. **Policy.** The vault's on-chain caps are read live (`policy()` and `spentUsdcByDay(currentDay())`, mirroring `_spendUsdc`, buys only) together with `paused()`. If an off-chain `PolicyLimits` is passed (`agent/src/policy`), the tighter of the two caps applies, plus max slippage and the issuer allowlist. If any check fails, the result is `{ status: 'blocked', violations }` and no quote is fetched.
3. **Balance.** The vault must hold `amountIn` of `tokenIn`.
   - A cash shortfall on a buy returns `needs_rebalance` with a plan: the source chain with the most vault cash, the rail from `railFor`, and the call `bridgeCash(target, data, amount)` on the source vault. Building the bridge calldata (LI.FI/CCTP) is a follow-up.
   - A short stock balance on a sell returns `insufficient_balance`.
4. **Re-quote and swap calldata.** Calls the Uniswap Trading API `/quote` with `swapper = vault` (classic routes only) and then `/swap` through the venue's `buildSwap`.
   - `target` is the Universal Router (`swap.to`).
   - `spender` is `vault.permit2()`, so the vault uses its on-chain Permit2 allowance path; if the vault has no Permit2, the router itself is the spender.
   - `minOut = amountOut × (1 − slippageBps / 10 000)`.
5. **Simulation.** Runs `eth_call` from `AGENT_ADDRESS`, else the address of `AGENT_PRIVATE_KEY`, else `vault.agent()`. Reverts are decoded from the vault's custom errors, `Error(string)` and `Panic`, including the router revert nested inside `CallFailed(bytes)`.
6. **Result.**
   - Dry run returns `{ status: 'dry_run', to: vault, data, value: '0', minOut, simulation, explorer }`.
   - Live sends the transaction, waits for the receipt and returns `{ status: 'sent', txHash, txUrl }`. If the simulation failed, it returns `simulation_failed` and sends nothing.

## Live broadcast gate
A transaction is broadcast only if **all three** of these hold: `EXECUTE_LIVE=true`, `AGENT_PRIVATE_KEY` is set, and the caller passes `dryRun: false`.

## Env
| Var | Use |
|---|---|
| `EXECUTE_LIVE` | `true` enables broadcasting (also needs the other two conditions above) |
| `AGENT_PRIVATE_KEY` | agent signer (hex). Never commit it |
| `AGENT_ADDRESS` | optional address to simulate from |
| `RPC_URL_<CHAIN>` | RPC override (see `rpcUrlsFor`) |
| `UNISWAP_API_KEY` | defaults to the proxy placeholder |
