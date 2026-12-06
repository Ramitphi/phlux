/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON assertions in tests */
import { describe, expect, it, vi } from 'vitest';
import type { Quote } from '@phlux/config';
import { createHederaActionApp, route } from '../../src/api/hedera-action';
import { actionConfig, hashscanTxUrl, type ActionDeps } from '../../src/orders/hedera-action';
import type { PipelineResponse } from '../../src/pipeline';

const quote = {
  venue: 'sodax',
  chain: 'hedera',
  token: {
    chain: 'hedera',
    address: '0.0.10880462',
    decimals: 8,
    symbol: 'GOOGL',
    asset: 'GOOGL',
    issuer: 'sodax',
    source: 't',
  },
  side: 'buy',
  amountIn: '1',
  amountOut: '1',
  avgPrice: 300,
  gasUsd: 0,
  quotedAt: '2026-12-06T00:00:00Z',
  raw: { inputSymbol: 'HBAR' },
} as Quote;

const pipeline = (
  decision: PipelineResponse['decision'],
  bestVenue = 'uniswap',
): PipelineResponse => ({
  source: 'live',
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 3,
  reference: null,
  ranked: [
    {
      rank: 1,
      venue: bestVenue,
      chain: bestVenue === 'sodax' ? 'hedera' : 'base',
      issuer: 'ondo',
      token: 'GOOGL',
      avgPrice: 299,
      gasUsd: 0,
      rebalanceCostUsd: null,
      effectivePrice: 299,
      reasons: [],
    },
  ],
  decision,
  reasons: [`decision: ${decision}`],
  errors: [],
  hcs: { status: 'skipped' },
  quotedAt: '2026-12-06T00:00:00.000Z',
});

const env = {
  ADMIN_TOKEN: 's3cret',
  HEDERA_NETWORK: 'mainnet',
  HEDERA_ACCOUNT_ID: '0.0.10977024',
  HEDERA_PRIVATE_KEY: '0x' + '11'.repeat(32),
};
const auth = { authorization: 'Bearer s3cret', 'content-type': 'application/json' };

function setup(
  o: { live?: boolean; decision?: PipelineResponse['decision']; associated?: boolean } = {},
) {
  const calls: string[] = [];
  let associated = o.associated ?? false;
  const deps: ActionDeps = {
    quote: vi.fn(async () => ({ quote, pipeline: pipeline(o.decision ?? 'execute') })),
    checkAssociation: vi.fn(async () => {
      calls.push('check');
      return associated
        ? { ready: true as const, balance: '0' }
        : { ready: false as const, reason: 'not_associated' as const };
    }),
    associate: vi.fn(async () => {
      calls.push('associate');
      associated = true;
      return '0.0.10977024@1765000000.123456789';
    }),
    execute: vi.fn(async () => {
      calls.push('swap');
      return { txIds: ['0x' + 'ab'.repeat(32)] };
    }),
    publish: vi.fn(async () => {
      calls.push('hcs');
      return { url: 'https://hashscan.io/mainnet/transaction/1.2', sequenceNumber: 7 };
    }),
    record: (p, recipient) => ({
      v: 1,
      agent: 'phlux.eth',
      ts: p.quotedAt,
      intent: `buy for ${recipient}`,
      reference: { src: 'none', px: 0, marketOpen: null },
      quotes: [],
      decision: p.decision,
      reasoning: '',
      txHashes: [],
    }),
    sleep: async () => undefined,
  };
  const vars = { ...env, HEDERA_ACTION_LIVE: o.live ? 'true' : 'false' };
  const app = createHederaActionApp({ env: () => vars, deps: () => deps });
  const buy = async (b: unknown, headers: Record<string, string> = auth) => {
    const res = await app.request('/buy', { method: 'POST', headers, body: JSON.stringify(b) });
    return { status: res.status, json: async () => (await res.json()) as Record<string, any> };
  };
  return { app, deps, calls, buy };
}

describe('POST /admin/hedera/buy', () => {
  it('is mounted at /admin/hedera', () => expect(route.basePath).toBe('/admin/hedera'));

  it('requires the admin token', async () => {
    const { buy, deps } = setup();
    expect((await buy({ notionalUsd: 3 }, { 'content-type': 'application/json' })).status).toBe(
      401,
    );
    expect((await buy({ notionalUsd: 3 }, { ...auth, authorization: 'Bearer nope' })).status).toBe(
      401,
    );
    expect(deps.quote).not.toHaveBeenCalled();
  });

  it('enforces HEDERA_ACTION_MAX_USD (default 5)', async () => {
    const { buy, deps } = setup({ live: true });
    const res = await buy({ asset: 'GOOGL', notionalUsd: 6 });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('over_cap');
    expect(deps.quote).not.toHaveBeenCalled();
  });

  it('is a dry run by default: plan only, no tx, no HCS', async () => {
    const { buy, deps } = setup();
    const res = await buy({ asset: 'GOOGL', notionalUsd: 3 });
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.status).toBe('dry-run');
    expect(j.plan[0]).toMatch(/TokenAssociateTransaction 0\.0\.10977024/);
    expect(j.reasons.at(-1)).toMatch(/not the cheapest venue.*deliberately buys on Hedera/);
    expect(deps.associate).not.toHaveBeenCalled();
    expect(deps.execute).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it('live: associates first, then swaps, then logs to HCS with HashScan links', async () => {
    const { buy, calls, deps } = setup({ live: true });
    const j = await (await buy({ asset: 'GOOGL', notionalUsd: 3 })).json();
    expect(j.status).toBe('filled');
    expect(calls).toEqual(['check', 'associate', 'check', 'swap', 'hcs']);
    expect(deps.execute).toHaveBeenCalledWith(quote, '0.0.10977024');
    expect(j.association.url).toBe(
      'https://hashscan.io/mainnet/transaction/0.0.10977024-1765000000-123456789',
    );
    expect(j.swap.urls[0]).toBe(hashscanTxUrl('mainnet', '0x' + 'ab'.repeat(32)));
    expect(j.hcs.sequenceNumber).toBe(7);
    const msg = vi.mocked(deps.publish).mock.calls[0]![0] as {
      txHashes: string[];
      decision: string;
    };
    expect(msg.decision).toBe('execute');
    expect(msg.txHashes).toHaveLength(2);
  });

  it('skips association when already associated', async () => {
    const { buy, calls } = setup({ live: true, associated: true });
    await buy({ asset: 'GOOGL', notionalUsd: 3 });
    expect(calls).toEqual(['check', 'swap', 'hcs']);
  });

  it('decision != execute → no association, no swap (decision still logged)', async () => {
    const { buy, deps } = setup({ live: true, decision: 'wait' });
    const j = await (await buy({ asset: 'GOOGL', notionalUsd: 3 })).json();
    expect(j.status).toBe('not-executed');
    expect(deps.associate).not.toHaveBeenCalled();
    expect(deps.execute).not.toHaveBeenCalled();
    expect(deps.publish).toHaveBeenCalledOnce();
  });

  it('allows 3 live calls per day, and replays an idempotency key without re-executing', async () => {
    const { buy, deps } = setup({ live: true, associated: true });
    const k = { ...auth, 'idempotency-key': 'abc' };
    await buy({ notionalUsd: 3 }, k);
    expect((await (await buy({ notionalUsd: 3 }, k)).json()).replayed).toBe(true);
    await buy({ notionalUsd: 3 });
    await buy({ notionalUsd: 3 });
    expect((await buy({ notionalUsd: 3 })).status).toBe(429);
    expect(deps.execute).toHaveBeenCalledTimes(3);
  });
});

describe('actionConfig live default', () => {
  it('is live when HEDERA_ACTION_LIVE is unset; "false" is the kill switch', () => {
    expect(actionConfig({}).live).toBe(true);
    expect(actionConfig({ HEDERA_ACTION_LIVE: 'true' }).live).toBe(true);
    expect(actionConfig({ HEDERA_ACTION_LIVE: 'false' }).live).toBe(false);
  });
});
