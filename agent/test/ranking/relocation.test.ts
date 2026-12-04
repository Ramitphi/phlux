import { describe, expect, it } from 'vitest';
import { relocationOpportunity } from '../../src/ranking';
import { quote, quotes, ref } from './fixtures';

// Holding Ondo GOOGLon on Robinhood Chain; it bids 289.487 while Robinhood's own GOOGL asks
// 289.253 on the same chain (WP-03): ~8 bps gross, ~6.9 bps after gas.
const held = quotes('GOOGL', 'sell', 100).find(
  (q) => q.token.symbol === 'GOOGLon' && q.chain === 'robinhood',
)!;
const holdings = [{ token: held.token, shares: 0.345 }];
const pool = [...quotes('GOOGL', 'sell', 100), ...quotes('GOOGL', 'buy', 100)];

describe('relocationOpportunity', () => {
  it('flags the cross-issuer trade above the threshold', () => {
    const c = relocationOpportunity({
      holdings,
      quotes: pool,
      reference: ref('GOOGL', 289),
      thresholdBps: 5,
    });
    expect(c).toHaveLength(1);
    const [best] = c;
    expect(best!.buy.token.symbol).toBe('GOOGL');
    expect(best!.netBps).toBeGreaterThan(5);
    expect(best!.netBps).toBeLessThan(8);
    expect(best!.netUsd).toBeCloseTo(0.345 * (289.487 - 289.253) - 0.0123 - 0.0068, 9);
    expect(best!.reasons.some((r) => r.includes('pyth'))).toBe(true);
  });

  it('finds nothing when the threshold exceeds the net spread', () => {
    expect(relocationOpportunity({ holdings, quotes: pool, thresholdBps: 10 })).toEqual([]);
  });

  it('a rich Base holding does not relocate to dearer chains', () => {
    const base = quote(['GOOGL', 'base', 'coinbase', 'GOOGLc', 'sell', 100, 288.543, 0.0071]);
    expect(
      relocationOpportunity({
        holdings: [{ token: base.token, shares: 1 }],
        quotes: pool,
        thresholdBps: 0,
      }),
    ).toEqual([]);
  });

  it('same-chain relocation is funded by the sale; cross-chain pays the cash move', () => {
    const args = { holdings, quotes: pool, thresholdBps: 5 };
    expect(relocationOpportunity({ ...args, cashByChain: {} })).toHaveLength(1);
    // Synthetic Base ask 17 bps under the Robinhood bid: worth it with cash on Base,
    // but moving the proceeds Robinhood → Base via LI.FI (0.25%) wipes out the spread.
    const cheapBase = quote(['GOOGL', 'base', 'coinbase', 'GOOGLc', 'buy', 100, 289.0, 0.0033]);
    const cross = { holdings, quotes: [held, cheapBase], thresholdBps: 5 };
    expect(relocationOpportunity({ ...cross, cashByChain: { base: 1000 } })).toHaveLength(1);
    expect(relocationOpportunity({ ...cross, cashByChain: { robinhood: 1000 } })).toEqual([]);
  });
});
