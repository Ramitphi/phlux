import {
  decodeFunctionData,
  encodeErrorResult,
  encodeAbiParameters,
  type Address,
  type Hex,
} from 'viem';
import { describe, expect, it, vi } from 'vitest';
import {
  applySlippage,
  decodeRevert,
  executeTrade,
  ExecutorError,
  liveEnabled,
  vaultAbi,
  type ExecuteRequest,
  type ExecutorDeps,
} from '../../src/executor';
import { createUniswapVenue } from '../../src/venues/uniswap';
import { GOOGLC, quoteResponse, swapResponse } from '../venues/uniswap/fixtures';

const VAULT = '0x1111111111111111111111111111111111111111' as Address;
const AGENT = '0x2222222222222222222222222222222222222222' as Address;
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3' as Address;
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

interface State {
  code?: Hex;
  paused?: boolean;
  policy?: [bigint, bigint, bigint];
  spent?: bigint;
  balance?: bigint;
  callError?: unknown;
  usdc?: Address;
}

function setup(s: State = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  fetch
    .mockResolvedValueOnce(json(quoteResponse({ swapper: VAULT })))
    .mockResolvedValueOnce(json(swapResponse));
  const reads: Record<string, unknown> = {
    usdc: s.usdc ?? USDC,
    permit2: PERMIT2,
    agent: AGENT,
    paused: s.paused ?? false,
    policy: s.policy ?? [5_000_000_000n, 10_000_000_000n, 0n],
    currentDay: 20_000n,
    spentUsdcByDay: s.spent ?? 0n,
    balanceOf: s.balance ?? 2_000_000_000n,
  };
  const client = {
    getCode: vi.fn(async () => s.code ?? '0x6080'),
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => reads[functionName]),
    call: vi.fn(async () => {
      if (s.callError) throw s.callError;
      return { data: '0x' };
    }),
    waitForTransactionReceipt: vi.fn(async () => ({ status: 'success', blockNumber: 123n })),
  };
  const sendTransaction = vi.fn(async () => `0x${'ab'.repeat(32)}` as Hex);
  const deps: ExecutorDeps = {
    venue: createUniswapVenue({ fetch, apiKey: 'proxy-injected' }),
    client: client as unknown as ExecutorDeps['client'],
    cash: async () => ({ ethereum: 5_000, base: 0 }),
    sendTransaction,
    env: {},
  };
  return { fetch, client, deps, sendTransaction };
}

const buy: ExecuteRequest = {
  token: GOOGLC,
  vault: VAULT,
  chain: 'base',
  side: 'buy',
  notionalUsd: 1000,
  slippageBps: 50,
};

describe('executeTrade', () => {
  it('dry run: re-quotes for the vault and encodes PhluxVault.execute via Permit2', async () => {
    const { fetch, client, deps, sendTransaction } = setup();
    const r = await executeTrade(buy, deps);
    expect(r.status).toBe('dry_run');
    if (r.status !== 'dry_run') return;
    const quoteBody = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
    expect(quoteBody.swapper).toBe(VAULT);
    expect(fetch).toHaveBeenCalledTimes(2); // /quote + /swap, no extra re-quote
    expect(r.minOut).toBe(applySlippage(344567127n, 50).toString());
    const { functionName, args } = decodeFunctionData({ abi: vaultAbi, data: r.data });
    expect(functionName).toBe('execute');
    expect(args).toEqual([
      swapResponse.swap.to,
      PERMIT2,
      '0x3593564c',
      USDC,
      1_000_000_000n,
      GOOGLC.address,
      BigInt(r.minOut),
    ]);
    expect(r.to).toBe(VAULT);
    expect(r.simulation).toEqual({ ok: true, from: AGENT });
    expect(client.call).toHaveBeenCalledWith({ account: AGENT, to: VAULT, data: r.data });
    expect(r.explorer.vault).toBe(`https://basescan.org/address/${VAULT}`);
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it('throws when the vault has no code on the chain', async () => {
    const { deps } = setup({ code: '0x' });
    await expect(executeTrade(buy, deps)).rejects.toMatchObject({ code: 'vault_not_deployed' });
  });

  it('rejects chains it cannot trade on and cash-token mismatches', async () => {
    await expect(executeTrade({ ...buy, chain: 'hedera' }, setup().deps)).rejects.toBeInstanceOf(
      ExecutorError,
    );
    const { deps } = setup({ usdc: AGENT });
    await expect(executeTrade(buy, deps)).rejects.toMatchObject({ code: 'cash_mismatch' });
  });

  it('blocks over the on-chain caps and when paused, without quoting', async () => {
    const { deps, fetch } = setup({
      paused: true,
      policy: [500_000_000n, 1_200_000_000n, 0n],
      spent: 300_000_000n,
    });
    const r = await executeTrade(buy, deps);
    expect(r).toMatchObject({
      status: 'blocked',
      violations: ['PAUSED', 'OVER_TRADE_CAP', 'OVER_DAILY_CAP'],
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('applies the tighter off-chain policy', async () => {
    const policy = {
      maxTradeUsdc: 100,
      dailyCapUsdc: 1000,
      allowedAssets: ['GOOGL'],
      allowedIssuers: ['ondo' as const],
      maxSlippageBps: 30,
      quoteMaxAgeSec: 60,
    };
    const r = await executeTrade({ ...buy, policy }, setup().deps);
    expect(r).toMatchObject({
      status: 'blocked',
      violations: ['OVER_TRADE_CAP', 'SLIPPAGE_TOO_HIGH', 'ISSUER_NOT_ALLOWED'],
    });
  });

  it('returns needs_rebalance with a bridgeCash plan on a cash shortfall', async () => {
    const { deps, fetch } = setup({ balance: 400_000_000n });
    const r = await executeTrade(buy, deps);
    expect(r).toEqual({
      status: 'needs_rebalance',
      shortfallUsd: 600,
      plan: {
        from: 'ethereum',
        to: 'base',
        amountUsd: 600,
        rail: 'cctp',
        call: 'PhluxVault.bridgeCash(target, data, amount)',
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('decodes the revert reason when the simulation fails', async () => {
    const inner = encodeErrorResult({
      abi: [{ type: 'error', name: 'Error', inputs: [{ type: 'string', name: 'message' }] }],
      errorName: 'Error',
      args: ['TRANSFER_FROM_FAILED'],
    });
    const data = encodeErrorResult({ abi: vaultAbi, errorName: 'CallFailed', args: [inner] });
    const err = Object.assign(new Error('execution reverted'), { cause: { data } });
    const r = await executeTrade(buy, setup({ callError: err }).deps);
    expect(r.status).toBe('dry_run');
    if (r.status === 'dry_run') {
      expect(r.simulation).toMatchObject({
        ok: false,
        revertReason: 'CallFailed: TRANSFER_FROM_FAILED',
      });
    }
  });

  it('never broadcasts when EXECUTE_LIVE=false, without AGENT_PRIVATE_KEY, or without dryRun:false', async () => {
    const key = `0x${'11'.repeat(32)}`;
    expect(liveEnabled({ dryRun: false }, { EXECUTE_LIVE: 'true' })).toBe(false);
    expect(
      liveEnabled({ dryRun: undefined }, { EXECUTE_LIVE: 'true', AGENT_PRIVATE_KEY: key }),
    ).toBe(false);
    expect(liveEnabled({ dryRun: false }, { EXECUTE_LIVE: 'false', AGENT_PRIVATE_KEY: key })).toBe(false);
    expect(liveEnabled({ dryRun: false }, { AGENT_PRIVATE_KEY: key })).toBe(true); // unset = on (WP-45)
    const { deps, sendTransaction } = setup();
    const r = await executeTrade(
      { ...buy, dryRun: false },
      { ...deps, env: { EXECUTE_LIVE: 'true' } },
    );
    expect(r.status).toBe('dry_run');
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it('live path (mocked signer): sends and returns the tx hash + explorer URL', async () => {
    const { deps, sendTransaction } = setup();
    const env = {
      EXECUTE_LIVE: 'true',
      AGENT_PRIVATE_KEY: `0x${'11'.repeat(32)}`,
      AGENT_ADDRESS: AGENT,
    };
    const r = await executeTrade({ ...buy, dryRun: false }, { ...deps, env });
    expect(r.status).toBe('sent');
    expect(sendTransaction).toHaveBeenCalledOnce();
    if (r.status === 'sent') {
      expect(r.txUrl).toBe(`https://basescan.org/tx/0x${'ab'.repeat(32)}`);
      expect(r.blockNumber).toBe('123');
    }
  });

  it('live path refuses to send when the simulation fails', async () => {
    const data = encodeErrorResult({ abi: vaultAbi, errorName: 'NotAgent' });
    const { deps, sendTransaction } = setup({ callError: { data } });
    const env = { EXECUTE_LIVE: 'true', AGENT_PRIVATE_KEY: `0x${'11'.repeat(32)}` };
    const r = await executeTrade({ ...buy, dryRun: false }, { ...deps, env });
    expect(r).toMatchObject({
      status: 'simulation_failed',
      simulation: { ok: false, revertReason: 'NotAgent()' },
    });
    expect(sendTransaction).not.toHaveBeenCalled();
  });
});

describe('decodeRevert', () => {
  it('formats custom errors with args and ignores junk', () => {
    const data = encodeErrorResult({
      abi: vaultAbi,
      errorName: 'InsufficientOutput',
      args: [1n, 2n],
    });
    expect(decodeRevert(data)).toBe('InsufficientOutput(1, 2)');
    expect(decodeRevert(encodeAbiParameters([{ type: 'uint256' }], [1n]))).toBeUndefined();
    expect(decodeRevert('0x')).toBeUndefined();
  });
});
