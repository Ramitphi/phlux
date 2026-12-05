import { describe, expect, it } from 'vitest';
import { rankQuotes } from '../../src/ranking';
import { CCTP_FIXED_USD } from '../../src/ranking/rebalance';
import { quotes } from './fixtures';

describe('rankQuotes with Arbitrum (cash-only vault chain)', () => {
  it('funds a Base buy from Arbitrum USDC over CCTP', () => {
    const q = quotes('GOOGL', 'buy', 10).filter((x) => x.chain === 'base');
    const r = rankQuotes({ quotes: q, cashByChain: { arbitrum: 50 }, sizeUsd: 10 });
    expect(r[0]!.quote.chain).toBe('base');
    expect(r[0]!.rebalanceCostUsd).toBeCloseTo(CCTP_FIXED_USD + 0.01, 6);
    expect(r[0]!.reasons).toContain('Base GOOGLc: moving $10 from Arbitrum costs $0.06');
  });

  it('never ranks an Arbitrum buy quote as reachable', () => {
    const base = quotes('GOOGL', 'buy', 10).find((x) => x.chain === 'base')!;
    const arb = {
      ...base,
      chain: 'arbitrum' as const,
      token: { ...base.token, chain: 'arbitrum' as const },
    };
    const r = rankQuotes({ quotes: [arb, base], cashByChain: { arbitrum: 50 }, sizeUsd: 10 });
    expect(r.map((x) => x.quote.chain)).toEqual(['base', 'arbitrum']);
    expect(r[1]!.effectivePrice).toBe(Infinity);
    expect(r[1]!.reasons[0]).toMatch(/not a buy target, Arbitrum is cash-only/);
  });
});
