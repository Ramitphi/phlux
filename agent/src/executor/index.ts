// Executor (WP-17): re-quote on Uniswap for the vault, encode PhluxVault.execute, pre-check, simulate,
// and (only when explicitly enabled) broadcast. Dry run by default. See README.md.
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  fallback,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  CHAIN_KEYS,
  getChain,
  rpcUrlsFor,
  type ChainKey,
  type IssuerToken,
  type Quote,
  type Side,
  type Venue,
} from '@phlux/config';
import { createUniswapVenue } from '../venues/uniswap';
import { toVaultPolicy, type PolicyLimits, type Violation } from '../policy';
import { railFor } from '../ranking/rebalance';
import { readVaultCash } from '../pipeline/cash';
import type { CashByChain } from '../ranking';
import { erc20BalanceAbi, vaultAbi } from './abi';
import { explainError } from './revert';
import { isLive } from '../live';

export { decodeRevert, explainError } from './revert';
export { vaultAbi } from './abi';

export interface ExecuteRequest {
  /** Winning quote (e.g. `RankedVenue.quote`); its token and amountIn are reused. */
  quote?: Quote;
  /** Alternatively, the issuer token to trade (from `@phlux/config` `tokensFor`). */
  token?: IssuerToken;
  vault: Address;
  chain: ChainKey;
  side: Side;
  notionalUsd: number;
  /** Base units of tokenIn; defaults to `quote.amountIn`, or notionalUsd in cash units for buys. */
  amountIn?: string;
  slippageBps: number;
  /** Default true. Live broadcast also needs EXECUTE_LIVE=true and AGENT_PRIVATE_KEY. */
  dryRun?: boolean;
  /** Off-chain policy; the vault's on-chain caps are always checked as well. */
  policy?: PolicyLimits;
}

type Reader = Pick<PublicClient, 'getCode' | 'readContract' | 'call' | 'waitForTransactionReceipt'>;
export interface ExecutorDeps {
  venue?: Venue;
  client?: Reader;
  cash?: (vault: Address) => Promise<CashByChain>;
  sendTransaction?: (tx: { to: Address; data: Hex }) => Promise<Hex>;
  env?: Record<string, string | undefined>;
}

export interface Simulation {
  ok: boolean;
  from: Address;
  revertReason?: string;
}

export interface RebalancePlan {
  from: ChainKey;
  to: ChainKey;
  amountUsd: number;
  rail: ReturnType<typeof railFor>;
  /** Called on the source-chain vault; bridge calldata (LI.FI / CCTP) is built by the rebalance step. */
  call: 'PhluxVault.bridgeCash(target, data, amount)';
}

export type ExecuteResult =
  | { status: 'blocked'; violations: Violation[]; reasons: string[] }
  | { status: 'needs_rebalance'; shortfallUsd: number; plan: RebalancePlan | null }
  | { status: 'insufficient_balance'; token: Address; have: string; need: string }
  | ({ status: 'dry_run' | 'simulation_failed' | 'sent' } & Prepared & {
        txHash?: Hex;
        txUrl?: string;
        blockNumber?: string;
      });

interface Prepared {
  chain: ChainKey;
  to: Address;
  data: Hex;
  value: '0';
  target: Address;
  spender: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: string;
  expectedOut: string;
  minOut: string;
  simulation: Simulation;
  explorer: { vault: string };
}

export class ExecutorError extends Error {
  override readonly name = 'ExecutorError';
  constructor(
    readonly code: 'unsupported_chain' | 'vault_not_deployed' | 'bad_request' | 'cash_mismatch',
    msg: string,
  ) {
    super(msg);
  }
}

export const applySlippage = (amountOut: bigint, bps: number): bigint =>
  (amountOut * BigInt(10_000 - bps)) / 10_000n;

export const liveEnabled = (
  req: Pick<ExecuteRequest, 'dryRun'>,
  env: Record<string, string | undefined>,
) => req.dryRun === false && isLive('EXECUTE_LIVE', env) && !!env.AGENT_PRIVATE_KEY;

function viemChain(chain: ChainKey, env: Record<string, string | undefined>) {
  const cfg = getChain(chain);
  const urls = rpcUrlsFor(chain, env);
  return defineChain({
    id: cfg.chainId!,
    name: cfg.name,
    nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: urls } },
  });
}

export async function executeTrade(
  req: ExecuteRequest,
  deps: ExecutorDeps = {},
): Promise<ExecuteResult> {
  const env = deps.env ?? process.env;
  const cfg = getChain(req.chain);
  const token = req.token ?? req.quote?.token;
  if (cfg.kind !== 'evm' || !cfg.tradeable || !cfg.cash || !cfg.chainId) {
    throw new ExecutorError('unsupported_chain', `executor does not trade on ${req.chain}`);
  }
  if (!token || token.chain !== req.chain)
    throw new ExecutorError('bad_request', 'token missing or on another chain');
  if (!Number.isInteger(req.slippageBps) || req.slippageBps < 0 || req.slippageBps >= 10_000) {
    throw new ExecutorError('bad_request', `invalid slippageBps ${req.slippageBps}`);
  }
  const client =
    deps.client ??
    createPublicClient({ transport: fallback(rpcUrlsFor(req.chain, env).map((u) => http(u))) });
  const vault = req.vault;
  const read = <T>(functionName: string, args: unknown[] = []) =>
    client.readContract({
      address: vault,
      abi: vaultAbi,
      functionName,
      args,
    } as never) as Promise<T>;

  // 1. Vault exists and is configured for this chain's cash token.
  const code = await client.getCode({ address: vault });
  if (!code || code === '0x')
    throw new ExecutorError('vault_not_deployed', `no vault code at ${vault} on ${req.chain}`);
  const [usdc, permit2, agent, paused, policy, day] = await Promise.all([
    read<Address>('usdc'),
    read<Address>('permit2'),
    read<Address>('agent'),
    read<boolean>('paused'),
    read<readonly [bigint, bigint, bigint]>('policy'),
    read<bigint>('currentDay'),
  ]);
  if (usdc.toLowerCase() !== cfg.cash.address.toLowerCase()) {
    throw new ExecutorError('cash_mismatch', `vault cash ${usdc} != config ${cfg.cash.address}`);
  }
  const [tokenIn, tokenOut] = (
    req.side === 'buy' ? [usdc, token.address] : [token.address, usdc]
  ) as [Address, Address];
  const amountIn = BigInt(
    req.amountIn ??
      req.quote?.amountIn ??
      (req.side === 'buy' ? Math.round(req.notionalUsd * 10 ** cfg.cash.decimals) : NaN),
  );
  if (amountIn <= 0n) throw new ExecutorError('bad_request', 'amountIn must be positive');

  // 2. Policy: on-chain caps (mirror of _spendUsdc, buys only) + optional off-chain limits.
  const violations: Violation[] = [];
  const reasons: string[] = [];
  const flag = (v: Violation, why: string) => (violations.push(v), reasons.push(`${v}: ${why}`));
  if (paused) flag('PAUSED', 'vault is paused by the owner');
  if (req.side === 'buy') {
    const spent = await read<bigint>('spentUsdcByDay', [day]);
    const off = req.policy ? toVaultPolicy(req.policy) : undefined;
    const maxTrade = off && off.maxTradeUsdc < policy[0] ? off.maxTradeUsdc : policy[0];
    const dailyCap = off && off.dailyCapUsdc < policy[1] ? off.dailyCapUsdc : policy[1];
    if (amountIn > maxTrade)
      flag('OVER_TRADE_CAP', `${amountIn} > ${maxTrade} cash units per trade`);
    if (spent + amountIn > dailyCap)
      flag('OVER_DAILY_CAP', `day total ${spent + amountIn} > ${dailyCap}`);
  }
  if (req.policy && req.slippageBps > req.policy.maxSlippageBps) {
    flag('SLIPPAGE_TOO_HIGH', `${req.slippageBps} bps > ${req.policy.maxSlippageBps} bps`);
  }
  if (req.policy && !req.policy.allowedIssuers.includes(token.issuer))
    flag('ISSUER_NOT_ALLOWED', token.issuer);
  if (violations.length) return { status: 'blocked', violations, reasons };

  // 3. Balance: the vault must hold tokenIn; a cash shortfall is a rebalance, not a failure.
  const have = (await client.readContract({
    address: tokenIn,
    abi: erc20BalanceAbi,
    functionName: 'balanceOf',
    args: [vault],
  })) as bigint;
  if (have < amountIn) {
    if (req.side === 'sell')
      return {
        status: 'insufficient_balance',
        token: tokenIn,
        have: String(have),
        need: String(amountIn),
      };
    const shortfallUsd = Number(amountIn - have) / 10 ** cfg.cash.decimals;
    return {
      status: 'needs_rebalance',
      shortfallUsd,
      plan: await planRebalance(vault, req.chain, shortfallUsd, deps, env),
    };
  }

  // 4. Re-quote with swapper = vault, then build Universal Router calldata (Permit2 path).
  const venue = deps.venue ?? createUniswapVenue();
  const fresh = await venue.quote({
    asset: token.asset,
    token,
    side: req.side,
    notionalUsd: req.notionalUsd,
    amountIn: amountIn.toString(),
    slippageBps: req.slippageBps,
    swapper: vault,
  } as Parameters<Venue['quote']>[0]);
  const swap = await venue.buildSwap!(fresh, vault);
  if (BigInt(swap.value || '0') !== 0n)
    throw new ExecutorError('bad_request', 'swap needs native value; vault.execute is not payable');
  const target = swap.to as Address;
  const spender = permit2 && !/^0x0{40}$/i.test(permit2) ? permit2 : target;
  const minOut = applySlippage(BigInt(fresh.amountOut), req.slippageBps);
  const data = encodeFunctionData({
    abi: vaultAbi,
    functionName: 'execute',
    args: [target, spender, swap.data as Hex, tokenIn, amountIn, tokenOut, minOut],
  });

  // 5. Simulate from the agent key (AGENT_ADDRESS, the signer, else vault.agent()).
  const from = (env.AGENT_ADDRESS ??
    (env.AGENT_PRIVATE_KEY
      ? privateKeyToAccount(env.AGENT_PRIVATE_KEY as Hex).address
      : agent)) as Address;
  const simulation: Simulation = { ok: true, from };
  try {
    await client.call({ account: from, to: vault, data });
  } catch (err) {
    Object.assign(simulation, { ok: false, revertReason: explainError(err) });
  }
  const prepared: Prepared = {
    chain: req.chain,
    to: vault,
    data,
    value: '0',
    target,
    spender,
    tokenIn,
    tokenOut,
    amountIn: amountIn.toString(),
    expectedOut: fresh.amountOut,
    minOut: minOut.toString(),
    simulation,
    explorer: { vault: `${cfg.explorerUrl}/address/${vault}` },
  };
  if (!liveEnabled(req, env)) return { status: 'dry_run', ...prepared };
  if (!simulation.ok) return { status: 'simulation_failed', ...prepared };

  // 6. Live: sign with AGENT_PRIVATE_KEY and wait for the receipt.
  const send =
    deps.sendTransaction ??
    ((tx) =>
      createWalletClient({
        account: privateKeyToAccount(env.AGENT_PRIVATE_KEY as Hex),
        chain: viemChain(req.chain, env),
        transport: http(rpcUrlsFor(req.chain, env)[0]),
      }).sendTransaction(tx));
  const txHash = await send({ to: vault, data });
  const receipt = await client.waitForTransactionReceipt({ hash: txHash });
  return {
    status: 'sent',
    ...prepared,
    txHash,
    txUrl: `${cfg.explorerUrl}/tx/${txHash}`,
    blockNumber: receipt.blockNumber.toString(),
    simulation:
      receipt.status === 'success'
        ? simulation
        : { ...simulation, ok: false, revertReason: 'reverted onchain' },
  };
}

/** Pick the EVM chain whose vault cash covers the shortfall best (same vault address everywhere). */
async function planRebalance(
  vault: Address,
  to: ChainKey,
  shortfallUsd: number,
  deps: ExecutorDeps,
  env: Record<string, string | undefined>,
): Promise<RebalancePlan | null> {
  const cash = await (deps.cash ?? ((v) => readVaultCash(v, env)))(vault).catch(
    () => ({}) as CashByChain,
  );
  const from = CHAIN_KEYS.filter(
    (c) => c !== to && railFor(c, to) !== 'none' && (cash[c] ?? 0) >= shortfallUsd,
  ).sort((a, b) => (cash[b] ?? 0) - (cash[a] ?? 0))[0];
  return from
    ? {
        from,
        to,
        amountUsd: shortfallUsd,
        rail: railFor(from, to),
        call: 'PhluxVault.bridgeCash(target, data, amount)',
      }
    : null;
}
