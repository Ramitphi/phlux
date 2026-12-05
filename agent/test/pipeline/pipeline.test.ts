import { describe, expect, it, vi } from 'vitest';
import type {
  ChainKey,
  Quote,
  QuoteRequest,
  ReferencePrice,
  Venue,
  VenueKind,
} from '@phlux/config';
import { quotePipeline, type PipelineDeps } from '../../src/pipeline';
import type { ReferenceSource } from '../../src/types.local';

const NOW = new Date('2026-12-04T19:00:00Z');
const quoteAt =
  (venue: VenueKind, px: number, gasUsd: number) =>
  async (r: QuoteRequest): Promise<Quote> => ({
    venue,
    chain: r.token.chain,
    token: r.token,
    side: r.side,
    amountIn: r.amountIn,
    amountOut: '1',
    avgPrice: px,
    gasUsd,
    quotedAt: NOW.toISOString(),
  });
const venue = (kind: VenueKind, chains: ChainKey[], quote: Venue['quote']): Venue => ({
  kind,
  supports: (c) => chains.includes(c),
  quote,
});
const ref = (price: number): ReferenceSource => ({
  id: 'chainlink',
  available: () => true,
  price: async (asset): Promise<ReferencePrice> => ({
    asset,
    price,
    source: 'chainlink',
    updatedAt: NOW.toISOString(),
    marketOpen: true,
  }),
});

const uni = venue('uniswap', ['ethereum', 'base', 'robinhood'], async (r) =>
  quoteAt(
    'uniswap',
    r.token.chain === 'robinhood' ? 300 : 301,
    r.token.chain === 'ethereum' ? 2 : 0.01,
  )(r),
);
const sodax = venue('sodax', ['hedera'], quoteAt('sodax', 299.9, 0.53));

const deps = (over: Partial<PipelineDeps> = {}): PipelineDeps => ({
  venues: async () => [uni, sodax],
  references: async () => [ref(300)],
  now: () => NOW,
  venueTimeoutMs: 50,
  ...over,
});
const REQ = { asset: 'googl', side: 'buy' as const, notionalUsd: 50 };

describe('quotePipeline', () => {
  it('ranks live quotes by effective price and explains the winner', async () => {
    const res = await quotePipeline(REQ, deps());
    expect(res.source).toBe('live');
    expect(res.asset).toBe('GOOGL');
    expect(res.reference).toMatchObject({ price: 300, source: 'chainlink', marketOpen: true });
    expect(res.ranked[0]).toMatchObject({ rank: 1, venue: 'uniswap', chain: 'robinhood' });
    const eff = res.ranked.map((r) => r.effectivePrice!);
    expect(eff).toEqual([...eff].sort((a, b) => a - b));
    expect(res.reasons[0]).toMatch(/^Robinhood \S+ wins: best price/);
    expect(res.reasons.join(' ')).toMatch(/Hedera \S+: \+\$0\.53 fixed fee dominates at \$50/);
    expect(res.reasons).toContain('decision: execute');
    expect(res.decision).toBe('execute');
    expect(res.errors).toEqual([]);
  });

  it('passes cash-token base units (6 decimals) as amountIn on buys', async () => {
    const seen: QuoteRequest[] = [];
    const spy = venue(
      'uniswap',
      ['base'],
      async (r) => (seen.push(r), quoteAt('uniswap', 300, 0)(r)),
    );
    await quotePipeline(REQ, deps({ venues: async () => [spy] }));
    expect(seen[0]).toMatchObject({ amountIn: '50000000', slippageBps: 100 });
  });

  it('reports a failing venue and a timed-out venue without failing the request', async () => {
    const bad = venue('uniswap', ['ethereum'], async () => {
      throw new Error('no_route');
    });
    const slow = venue('uniswap', ['base'], () => new Promise(() => {}));
    const res = await quotePipeline(REQ, deps({ venues: async () => [bad, slow, sodax] }));
    expect(res.source).toBe('live');
    expect(res.ranked.map((r) => r.chain)).toEqual(['hedera']);
    expect(res.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ venue: 'uniswap', chain: 'ethereum', error: 'no_route' }),
        expect.objectContaining({
          venue: 'uniswap',
          chain: 'base',
          error: expect.stringMatching(/timed out/),
        }),
      ]),
    );
  });

  it('falls back to a labelled mock when every venue fails', async () => {
    const bad = venue('sodax', ['hedera'], async () => {
      throw new Error('down');
    });
    const res = await quotePipeline(REQ, deps({ venues: async () => [bad] }));
    expect(res).toMatchObject({ source: 'mock', decision: 'wait', hcs: { status: 'skipped' } });
    expect(res.errors).toHaveLength(1);
  });

  it('escalates a $500 order over the per-trade cap', async () => {
    const res = await quotePipeline({ ...REQ, notionalUsd: 500 }, deps());
    expect(res.decision).toBe('escalate');
    expect(res.reasons.some((r) => r.startsWith('OVER_TRADE_CAP'))).toBe(true);
  });

  it('logs to HCS fire-and-forget; a failing publish does not break the response', async () => {
    const publish = vi.fn().mockRejectedValue(new Error('grpc down'));
    const res = await quotePipeline(
      REQ,
      deps({ hcs: { dryRun: false, publish }, topicId: '0.0.7' }),
    );
    expect(res.hcs).toEqual({ topicId: '0.0.7', status: 'logged' });
    expect(publish).toHaveBeenCalledWith(
      '0.0.7',
      expect.objectContaining({ v: 1, decision: 'execute', chain: 'robinhood' }),
    );
    const dry = await quotePipeline(
      REQ,
      deps({ hcs: { dryRun: true, publish: vi.fn().mockResolvedValue({}) } }),
    );
    expect(dry.hcs).toEqual({ topicId: '0.0.0', status: 'dry-run' });
    const hang = await quotePipeline(
      REQ,
      deps({
        hcs: { dryRun: false, publish: () => new Promise(() => {}) },
        topicId: '0.0.7',
        hcsTimeoutMs: 10,
      }),
    );
    expect(hang.source).toBe('live');
  });

  it('uses vault cash for the rebalance cost when given, and says so when not', async () => {
    const cash = vi.fn().mockResolvedValue({ base: 1000 });
    const res = await quotePipeline({ ...REQ, vault: `0x${'1'.repeat(40)}` }, deps({ cash }));
    expect(cash).toHaveBeenCalled();
    expect(res.ranked.find((r) => r.chain === 'base')?.rebalanceCostUsd).toBe(0);
    expect(res.ranked.find((r) => r.chain === 'robinhood')!.rebalanceCostUsd).toBeGreaterThan(0);
    const none = await quotePipeline(REQ, deps());
    expect(none.reasons.join(' ')).toMatch(/no vault given/);
  });

  it('moves quotes far from the reference out of ranked into errors', async () => {
    const thin = venue('uniswap', ['ethereum', 'base', 'robinhood'], async (r) =>
      quoteAt('uniswap', r.token.chain === 'robinhood' ? 6402.9 : 285.5, 0.01)(r),
    );
    const res = await quotePipeline(
      REQ,
      deps({ venues: async () => [thin, sodax], references: async () => [ref(285.01)] }),
    );
    expect(res.ranked.some((r) => r.chain === 'robinhood')).toBe(false);
    expect(res.ranked.length).toBeGreaterThan(0);
    const err = res.errors.filter((e) => e.chain === 'robinhood');
    expect(err.length).toBeGreaterThan(0);
    expect(err[0]).toMatchObject({
      venue: 'uniswap',
      error: 'price 2,147% off reference (thin pool?)',
    });
    expect(res.reasons.join(' ')).toMatch(
      /dropped uniswap · robinhood · \S+: \$6402\.90 is 2,147% off/,
    );
    // sodax at 299.9 is 5.2% off: inside the 10% default.
    expect(res.ranked.some((r) => r.chain === 'hedera')).toBe(true);
  });

  it('honours MAX_QUOTE_DIVERGENCE_BPS and keeps everything without a reference', async () => {
    vi.stubEnv('MAX_QUOTE_DIVERGENCE_BPS', '1');
    try {
      const tight = await quotePipeline(REQ, deps());
      expect(tight.ranked.map((r) => r.chain)).not.toContain('hedera'); // 299.9 vs 300 = 3.3 bps
      expect(tight.errors.some((e) => e.chain === 'hedera')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
    const noRef = await quotePipeline(REQ, deps({ references: async () => [] }));
    expect(noRef.errors).toEqual([]);
    expect(noRef.ranked.length).toBe((await quotePipeline(REQ, deps())).ranked.length);
  });
});
