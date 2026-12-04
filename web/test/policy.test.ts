import { describe, expect, it } from 'vitest';
import {
  AgentApiError,
  OWNER_ACTIONS,
  agentApiBase,
  bpsToPercent,
  describeLimits,
  fetchUiPolicy,
  formatDuration,
  type UiPolicy,
} from '@/lib/policy';

const POLICY: UiPolicy = {
  defaults: {
    maxTradeUsdc: 100,
    dailyCapUsdc: 1000,
    allowedAssets: ['GOOGL', 'TSLA'],
    allowedIssuers: ['xstocks'],
    maxSlippageBps: 50,
    quoteMaxAgeSec: 30,
    refMaxAgeSec: 120,
  },
  previewMaxUsd: 100,
  live: { orders: false, ensRegister: true },
  hederaNetwork: 'testnet',
};

const json =
  (status: number, body: unknown): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });

describe('policy helpers', () => {
  it('formats bps and durations in plain English', () => {
    expect(bpsToPercent(50)).toBe('0.5%');
    expect(bpsToPercent(100)).toBe('1%');
    expect(formatDuration(1)).toBe('1 second');
    expect(formatDuration(30)).toBe('30 seconds');
    expect(formatDuration(120)).toBe('2 minutes');
  });

  it('describes every limit', () => {
    const lines = describeLimits(POLICY.defaults);
    expect(lines.map((l) => l.label)).toEqual([
      'Max per trade',
      'Daily cap',
      'Allowed assets',
      'Allowed issuers',
      'Max slippage',
      'Quote freshness',
      'Reference price freshness',
    ]);
    expect(lines[0]!.value).toBe('$100 USDC');
    expect(lines[1]!.plain).toContain('$1,000');
    expect(lines[2]!.value).toBe('GOOGL, TSLA');
    expect(lines[4]!.plain).toContain('0.5%');
    expect(describeLimits({ ...POLICY.defaults, allowedIssuers: [] })[3]!.value).toBe('none');
  });

  it('lists owner-only vault functions', () => {
    expect(OWNER_ACTIONS.map((a) => a.fn)).toEqual(
      expect.arrayContaining([
        'withdraw',
        'pause',
        'unpause',
        'setPolicy',
        'setAgent',
        'ownerExecute',
      ]),
    );
  });

  it('normalises the base URL', () => {
    expect(agentApiBase('https://x.test/')).toBe('https://x.test');
    expect(agentApiBase('')).toBeNull();
  });
});

describe('fetchUiPolicy', () => {
  it('returns the policy', async () => {
    await expect(fetchUiPolicy('https://x.test', json(200, POLICY))).resolves.toEqual(POLICY);
  });

  it('surfaces HTTP errors with the API code', async () => {
    const err = await fetchUiPolicy('https://x.test', json(503, { error: 'down' })).catch((e) => e);
    expect(err).toBeInstanceOf(AgentApiError);
    expect(err.code).toBe('down');
  });

  it('flags network failures and bad shapes (no silent mocks)', async () => {
    const offline: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    await expect(fetchUiPolicy('https://x.test', offline)).rejects.toMatchObject({
      code: 'unreachable',
    });
    await expect(fetchUiPolicy('https://x.test', json(200, {}))).rejects.toMatchObject({
      code: 'bad_shape',
    });
  });
});
