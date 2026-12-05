import type { RankedVenue, ReferencePrice } from '@phlux/config';
import { describe, expect, it } from 'vitest';
import { dayIndex, evaluate, toVaultPolicy, type EvaluateInput } from '../../src/policy';

const NOW = new Date('2026-12-04T15:00:00Z');
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();

const venue = (o: Partial<RankedVenue> = {}, q: Partial<RankedVenue['quote']> = {}): RankedVenue => ({
  quote: {
    venue: 'uniswap', chain: 'base', side: 'buy', amountIn: '100000000', amountOut: '1', avgPrice: 100, gasUsd: 0.1,
    token: { chain: 'base', address: '0xabc', decimals: 18, symbol: 'GOOGLon', asset: 'GOOGL', issuer: 'ondo', source: 'test' },
    priceImpactBps: 10, quotedAt: ago(5), ...q,
  },
  effectivePrice: 100, premiumBps: 20, rebalanceCostUsd: 0, rank: 1, reasons: [], ...o,
});
const ref = (source: string, price: number, o: Partial<ReferencePrice> = {}): ReferencePrice => ({
  asset: 'GOOGL', price, source, updatedAt: ago(10), marketOpen: true, ...o,
});

const base = (o: Partial<EvaluateInput> = {}, intent: Partial<EvaluateInput['intent']> = {}): EvaluateInput => ({
  policy: {
    maxTradeUsdc: 100, dailyCapUsdc: 250, allowedAssets: ['GOOGL'], allowedIssuers: ['ondo'],
    maxSlippageBps: 50, quoteMaxAgeSec: 30,
  },
  intent: { asset: 'GOOGL', side: 'buy', notionalUsd: 100, ...intent },
  ranked: [venue()],
  reference: [ref('chainlink', 100), ref('pyth', 100.2)],
  spentTodayUsd: 0,
  now: NOW,
  paused: false,
  ...o,
});

describe('policy.evaluate', () => {
  it('executes a clean trade via the agent', () => {
    const r = evaluate(base());
    expect(r).toMatchObject({ decision: 'execute', violations: [], executor: 'agent' });
  });

  it.each([
    ['PAUSED', base({ paused: true }), 'reject'],
    ['ASSET_NOT_ALLOWED', base({}, { asset: 'TSLA' }), 'reject'],
    ['ISSUER_NOT_ALLOWED', base({ ranked: [venue({}, { token: { ...venue().quote.token, issuer: 'xstocks' } })] }), 'reject'],
    ['OVER_TRADE_CAP', base({}, { notionalUsd: 100.000001 }), 'escalate'],
    ['OVER_DAILY_CAP', base({ spentTodayUsd: 150.01 }), 'escalate'],
    ['SLIPPAGE_TOO_HIGH', base({ ranked: [venue({}, { priceImpactBps: 51 })] }), 'wait'],
    ['QUOTE_STALE', base({ ranked: [venue({}, { quotedAt: ago(31) })] }), 'wait'],
    ['QUOTE_STALE', base({ ranked: [venue({}, { expiresAt: ago(0) })] }), 'wait'],
    ['REF_DIVERGENT', base({ reference: [ref('chainlink', 100), ref('pyth', 100.51)] }), 'wait'],
    ['REF_STALE', base({ reference: [ref('chainlink', 100), ref('pyth', 100, { updatedAt: ago(121) })] }), 'wait'],
    ['REF_STALE', base({ reference: [] }), 'wait'],
    ['MARKET_CLOSED', base({ reference: [ref('pyth', 100, { marketOpen: false })] }), 'wait'],
    ['PREMIUM_TOO_HIGH', base({ ranked: [venue({ premiumBps: 101 })] }), 'wait'],
    ['PREMIUM_TOO_HIGH', base({ ranked: [venue({ premiumBps: -101 })] }, { side: 'sell' }), 'wait'],
  ] as const)('%s → %s', (v, input, decision) => {
    const r = evaluate(input);
    expect(r.violations).toEqual([v]);
    expect(r.decision).toBe(decision);
    expect(r.executor).toBeUndefined();
  });

  it('allows values exactly at every limit', () => {
    const r = evaluate(base({
      spentTodayUsd: 150,
      ranked: [venue({ premiumBps: 100 }, { priceImpactBps: 50, quotedAt: ago(30) })],
      reference: [ref('chainlink', 100, { updatedAt: ago(120) }), ref('pyth', 100.5)],
    }));
    expect(r).toMatchObject({ decision: 'execute', violations: [] });
  });

  it('does not apply USDC caps to sells (vault only caps tokenIn == USDC)', () => {
    expect(evaluate(base({ spentTodayUsd: 1000 }, { side: 'sell', notionalUsd: 500 })).decision).toBe('execute');
  });

  it('treats an unknown market state as open', () => {
    expect(evaluate(base({ reference: [ref('pyth', 100, { marketOpen: null })] })).decision).toBe('execute');
  });

  it('waits when there are no quotes, escalates if urgent', () => {
    expect(evaluate(base({ ranked: [] })).decision).toBe('wait');
    expect(evaluate(base({ ranked: [] }, { urgent: true })).decision).toBe('escalate');
  });

  it('escalates market problems when the intent is urgent', () => {
    const r = evaluate(base({ reference: [ref('pyth', 100, { marketOpen: false })] }, { urgent: true }));
    expect(r).toMatchObject({ decision: 'escalate', violations: ['MARKET_CLOSED'] });
  });

  describe('allowMarketClosed (off-hours trading)', () => {
    const closed = (o: Partial<ReferencePrice> = {}) => [ref('chainlink', 100, { marketOpen: false, ...o })];
    const withPolicy = (extra: object, o: Partial<EvaluateInput>) => {
      const b = base(o);
      return { ...b, policy: { ...b.policy, ...extra } };
    };

    it('executes while the market is closed and notes why', () => {
      const r = evaluate(withPolicy({ allowMarketClosed: true }, { reference: closed() }));
      expect(r).toMatchObject({ decision: 'execute', violations: [] });
      expect(r.reasons.join(' ')).toMatch(/market closed/);
    });

    it('accepts a weekend-old reference (up to 72 h) when off-hours trading is on', () => {
      const r = evaluate(withPolicy({ allowMarketClosed: true }, { reference: closed({ updatedAt: ago(44 * 3600) }) }));
      expect(r.decision).toBe('execute');
      const old = evaluate(withPolicy({ allowMarketClosed: true }, { reference: closed({ updatedAt: ago(73 * 3600) }) }));
      expect(old.violations).toEqual(['REF_STALE']);
    });

    it('still applies the premium check against the last close', () => {
      const r = evaluate(withPolicy({ allowMarketClosed: true }, { reference: closed(), ranked: [venue({ premiumBps: 150 })] }));
      expect(r).toMatchObject({ decision: 'wait', violations: ['PREMIUM_TOO_HIGH'] });
    });

    it('keeps the normal reference age while the market is open', () => {
      const r = evaluate(withPolicy({ allowMarketClosed: true }, { reference: [ref('chainlink', 100, { updatedAt: ago(121) })] }));
      expect(r.violations).toEqual(['REF_STALE']);
    });
  });

  it('evaluates the best-ranked venue regardless of array order', () => {
    const r = evaluate(base({ ranked: [venue({ rank: 2, premiumBps: 500 }), venue({ rank: 1 })] }));
    expect(r.decision).toBe('execute');
    expect(r.venue?.rank).toBe(1);
  });
});

describe('precedence', () => {
  it('reject > escalate > wait, reporting every violation', () => {
    const r = evaluate(base({ paused: true, reference: [] }, { notionalUsd: 500 }));
    expect(r.decision).toBe('reject');
    expect(r.violations).toEqual(['PAUSED', 'OVER_TRADE_CAP', 'OVER_DAILY_CAP', 'REF_STALE']);
    expect(r.reasons).toHaveLength(4);
    expect(evaluate(base({ reference: [] }, { notionalUsd: 500 })).decision).toBe('escalate');
  });
});

describe('owner escalation path', () => {
  it('over-cap → escalate, then owner approval executes via ownerExecute', () => {
    expect(evaluate(base({}, { notionalUsd: 1000 })).decision).toBe('escalate');
    const r = evaluate(base({ spentTodayUsd: 250 }, { notionalUsd: 1000, ownerApproved: true }));
    expect(r).toMatchObject({ decision: 'execute', violations: [], executor: 'owner' });
  });

  it('owner path works while paused but still enforces allowlists and market checks', () => {
    expect(evaluate(base({ paused: true }, { ownerApproved: true })).executor).toBe('owner');
    expect(evaluate(base({}, { asset: 'TSLA', ownerApproved: true })).decision).toBe('reject');
    expect(evaluate(base({ reference: [] }, { ownerApproved: true })).decision).toBe('wait');
  });
});

describe('day bucket (mirrors block.timestamp / 1 days)', () => {
  it('rolls over at 00:00:00 UTC', () => {
    const last = new Date('2026-12-04T23:59:59Z');
    const first = new Date('2026-12-05T00:00:00Z');
    expect(dayIndex(first)).toBe(dayIndex(last) + 1);
    expect(dayIndex(first)).toBe(Math.floor(first.getTime() / 1000 / 86_400));
  });

  it("resets yesterday's spend, keeps today's", () => {
    const today = dayIndex(NOW);
    expect(evaluate(base({ spentTodayUsd: 250, spentDay: today - 1 })).decision).toBe('execute');
    expect(evaluate(base({ spentTodayUsd: 250, spentDay: today })).violations).toEqual(['OVER_DAILY_CAP']);
  });
});

describe('toVaultPolicy', () => {
  it('maps to USDC base units (6 decimals)', () => {
    const p = toVaultPolicy({ ...base().policy, maxTradeUsdc: 100.5, dailyBridgeCapUsdc: 0.000001 });
    expect(p).toEqual({ maxTradeUsdc: 100_500_000n, dailyCapUsdc: 250_000_000n, dailyBridgeCapUsdc: 1n });
    expect(toVaultPolicy(base().policy).dailyBridgeCapUsdc).toBe(0n);
    expect(() => toVaultPolicy({ ...base().policy, dailyCapUsdc: -1 })).toThrow();
  });
});
