import { describe, expect, it, vi } from 'vitest';
import { getChain, type VaultChainKey } from '@phlux/config';
import { createVaultEventsApp, route } from '../../../src/api/vault-events';
import {
  normaliseVaultLog,
  readVaultEvents,
  type Reader,
} from '../../../src/api/vault-events/events';

const VAULT = `0x${'aa'.repeat(20)}` as const;
const OWNER = `0x${'bb'.repeat(20)}` as const;
const USDC = getChain('base').cash!.address;
const TOKEN = `0x${'cc'.repeat(20)}`;
const log = (
  eventName: string,
  args: Record<string, unknown>,
  tx: string,
  block: bigint,
  logIndex = 0,
) => ({
  eventName,
  args,
  transactionHash: tx,
  blockNumber: block,
  logIndex,
});

/** Base: a deposit, an agent trade (with its own cash transfer in), a withdraw, a pause. */
function baseReader(): Reader {
  return {
    getCode: async () => '0x6080',
    readContract: async () => OWNER,
    getBlockNumber: async () => 250_000n,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      timestamp: 1_700_000_000n + blockNumber,
    }),
    getLogs: async (p: {
      events?: unknown;
      args?: { to?: string; from?: string };
      fromBlock: bigint;
      toBlock: bigint;
    }) => {
      const inRange = (b: bigint) => b >= p.fromBlock && b <= p.toBlock;
      let all;
      if (p.events) {
        all = [
          log(
            'Executed',
            {
              target: TOKEN,
              tokenIn: USDC,
              tokenOut: TOKEN,
              amountIn: 50_000_000n,
              amountOut: 10n ** 17n,
            },
            '0x02',
            240_000n,
          ),
          log('Withdrawn', { token: USDC, to: OWNER, amount: 5_000_000n }, '0x03', 245_000n),
          log('Paused', {}, '0x04', 249_000n),
        ];
      } else if (!p.args?.from) {
        all = [
          log('Transfer', { from: OWNER, to: VAULT, value: 100_000_000n }, '0x01', 230_000n),
          log('Transfer', { from: TOKEN, to: VAULT, value: 1n }, '0x02', 240_000n, 1),
        ];
      } else {
        all = [log('Transfer', { from: VAULT, to: OWNER, value: 5_000_000n }, '0x03', 245_000n, 1)];
      }
      return all.filter((l) => inRange(l.blockNumber));
    },
  } as unknown as Reader;
}
const client = (chain: VaultChainKey): Reader =>
  chain === 'base'
    ? baseReader()
    : chain === 'robinhood'
      ? ({ getCode: async () => undefined } as unknown as Reader)
      : ({
          getCode: async () => {
            throw new Error('rpc down\nstack');
          },
        } as unknown as Reader);

describe('readVaultEvents', () => {
  it('merges vault events and stand-alone cash transfers, newest first; chains fail alone', async () => {
    const getLogs = vi.fn(baseReader().getLogs);
    const r = await readVaultEvents(VAULT, {
      env: {},
      client: (c) => (c === 'base' ? ({ ...baseReader(), getLogs } as Reader) : client(c)),
      chunk: 10_000n,
    });
    expect(r.events.map((e) => e.kind)).toEqual(['pause', 'withdraw', 'trade', 'deposit']);
    const [pause, withdraw, trade, deposit] = r.events;
    expect(deposit).toMatchObject({ chain: 'base', txHash: '0x01', summary: 'Deposited 100 USDC' });
    expect(deposit!.explorerUrl).toBe(`${getChain('base').explorerUrl}/tx/0x01`);
    expect(trade!.amounts[0]).toMatchObject({ amount: '50', symbol: 'USDC' });
    expect(withdraw!.summary).toBe('Withdrew 5 USDC');
    expect(pause!.ts).toBe(new Date((1_700_000_000 + 249_000) * 1000).toISOString());
    expect(r.chains).toEqual([
      { chain: 'base', status: 'ok', fromBlock: '50000', toBlock: '250000' },
      { chain: 'robinhood', status: 'no_vault' },
      { chain: 'arbitrum', status: 'error', error: 'rpc down' },
    ]);
    // 200k lookback in 10k chunks → 21 ranges × 3 queries.
    expect(getLogs).toHaveBeenCalledTimes(63);
  });

  it('VAULT_EVENTS_FROM_BLOCK_<CHAIN> sets the start block', async () => {
    const r = await readVaultEvents(VAULT, {
      env: { VAULT_EVENTS_FROM_BLOCK_BASE: '235000' },
      client,
      chunk: 100_000n,
    });
    expect(r.chains[0]).toMatchObject({ fromBlock: '235000' });
    expect(r.events.map((e) => e.txHash)).toEqual(['0x04', '0x03', '0x02']);
  });
});

describe('normaliseVaultLog', () => {
  const n = (name: string, args: Record<string, unknown> = {}) =>
    normaliseVaultLog('base', log(name, args, '0x9', 1n));
  it('labels every vault event', () => {
    expect(
      n('OwnerExecuted', { tokenIn: USDC, tokenOut: TOKEN, amountIn: 1_000_000n, amountOut: 1n })
        ?.kind,
    ).toBe('owner_trade');
    expect(n('Bridged', { amount: 2_000_000n })?.summary).toBe('Bridged 2 USDC out of Base');
    expect(
      n('PolicySet', {
        maxTradeUsdc: 100_000_000n,
        dailyCapUsdc: 500_000_000n,
        dailyBridgeCapUsdc: 0n,
      })?.summary,
    ).toBe('Limits set: max trade $100, daily $500, bridge/day $0');
    expect(n('AgentSet', { agent: OWNER })?.kind).toBe('agent');
    expect(n('Unpaused')?.kind).toBe('unpause');
    expect(n('AllowedTokenSet')).toBeNull();
  });
});

describe('GET /v1/ui/vault-events', () => {
  const data = {
    chains: [],
    events: [
      {
        chain: 'base',
        kind: 'deposit',
        ts: 't',
        txHash: '0x1',
        explorerUrl: 'u',
        amounts: [],
        summary: 's',
        block: 1n,
        logIndex: 0,
      },
    ],
  };
  it('is discovered at /v1/ui', () => expect(route.basePath).toBe('/v1/ui'));

  it('returns events without internal sort keys, caches per vault, validates input', async () => {
    const read = vi.fn().mockResolvedValue(data);
    const app = createVaultEventsApp({ env: () => ({}), read: read as never });
    const res = await app.request(`/vault-events?vault=${VAULT}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Record<string, unknown>[] };
    expect(body.events[0]).toEqual({
      chain: 'base',
      kind: 'deposit',
      ts: 't',
      txHash: '0x1',
      explorerUrl: 'u',
      amounts: [],
      summary: 's',
    });
    await app.request(`/vault-events?vault=${VAULT.toUpperCase().replace('0X', '0x')}`);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await app.request('/vault-events?vault=nope')).status).toBe(400);
  });

  it('rate-limits uncached reads and honours UI_ENABLED=false', async () => {
    const read = vi.fn().mockResolvedValue(data);
    const app = createVaultEventsApp({
      env: () => ({}),
      read: read as never,
      limit: 1,
      cacheMs: -1,
    });
    expect((await app.request(`/vault-events?vault=${VAULT}`)).status).toBe(200);
    expect((await app.request(`/vault-events?vault=${VAULT}`)).status).toBe(429);
    const off = createVaultEventsApp({ env: () => ({ UI_ENABLED: 'false' }), read: read as never });
    expect((await off.request(`/vault-events?vault=${VAULT}`)).status).toBe(404);
  });
});
