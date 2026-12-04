import { describe, expect, it } from 'vitest';
import { defaultRebalanceCost, rankQuotes, railFor } from '../../src/ranking';
import { quotes, ref } from './fixtures';

const top = (r: ReturnType<typeof rankQuotes>) =>
  `${r[0]!.quote.chain}/${r[0]!.quote.token.symbol}`;

describe('rankQuotes', () => {
  it('$10 buy favours the chain that already holds cash', () => {
    const q = quotes('GOOGL', 'buy', 10).filter((x) => x.chain !== 'hedera');
    const onBase = rankQuotes({ quotes: q, cashByChain: { base: 50 }, sizeUsd: 10 });
    expect(top(onBase)).toBe('base/GOOGLc');
    expect(onBase[0]!.rebalanceCostUsd).toBe(0);
    expect(onBase[0]!.reasons).toContain('Base GOOGLc: cash on hand');

    const onRh = rankQuotes({ quotes: q, cashByChain: { robinhood: 50 }, sizeUsd: 10 });
    expect(top(onRh)).toBe('robinhood/GOOGL');
    expect(onRh.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('$1k buy can favour Ethereum when the cash is there', () => {
    const r = rankQuotes({
      quotes: quotes('TSLA', 'buy', 1000),
      cashByChain: { ethereum: 5000 },
      sizeUsd: 1000,
    });
    expect(top(r)).toBe('ethereum/TSLAon');
    const base = r.find((x) => x.quote.chain === 'base')!;
    expect(base.rebalanceCostUsd).toBeCloseTo(0.24, 6); // CCTP $0.05 + $0.19 Ethereum gas
    // With cash everywhere, the raw Robinhood price wins instead.
    const all = rankQuotes({
      quotes: quotes('TSLA', 'buy', 1000),
      cashByChain: { ethereum: 5000, base: 5000, robinhood: 5000 },
      sizeUsd: 1000,
    });
    expect(top(all)).toBe('robinhood/TSLA');
  });

  it("Hedera's fixed SODAX fee penalizes small orders", () => {
    const r = rankQuotes({
      quotes: quotes('GOOGL', 'buy', 10),
      cashByChain: { hedera: 100, robinhood: 100 },
      sizeUsd: 10,
    });
    const hedera = r.find((x) => x.quote.chain === 'hedera')!;
    expect(hedera.rank).toBeGreaterThan(1);
    expect(hedera.effectivePrice).toBeCloseTo(289.2 * 1.053, 6);
    expect(hedera.reasons).toContain('Hedera GOOGLs: +$0.53 fixed fee dominates at $10');
  });

  it('Hedera is unreachable without cash there; ranks first when it is the only funded chain', () => {
    const noCash = rankQuotes({
      quotes: quotes('GOOGL', 'buy', 10),
      cashByChain: { base: 100 },
      sizeUsd: 10,
    });
    expect(noCash.at(-1)!.quote.chain).toBe('hedera');
    expect(noCash.at(-1)!.effectivePrice).toBe(Infinity);
    expect(railFor('base', 'hedera')).toBe('none');
    const only = rankQuotes({
      quotes: quotes('GOOGL', 'buy', 10),
      cashByChain: { hedera: 100 },
      sizeUsd: 10,
    });
    expect(top(only)).toBe('hedera/GOOGLs');
  });

  it('sell direction: higher proceeds rank first, no rebalance', () => {
    const r = rankQuotes({ quotes: quotes('GOOGL', 'sell', 100), cashByChain: {}, sizeUsd: 100 });
    expect(r.map((x) => `${x.quote.chain}/${x.quote.token.symbol}`)).toEqual([
      'robinhood/GOOGLon',
      'robinhood/GOOGL',
      'base/GOOGLc',
      'ethereum/GOOGLon',
    ]);
    expect(r[0]!.effectivePrice).toBeCloseTo(289.487 * (1 - 0.0123 / 100), 6);
    expect(r.every((x) => x.rebalanceCostUsd === 0)).toBe(true);
  });

  it('premiumBps only with a reference', () => {
    const q = quotes('GOOGL', 'buy', 100);
    const without = rankQuotes({ quotes: q, cashByChain: { robinhood: 500 }, sizeUsd: 100 });
    expect(
      without.every(
        (x) => x.premiumBps === undefined && !x.reasons.some((s) => s.includes('pyth')),
      ),
    ).toBe(true);
    const withRef = rankQuotes({
      quotes: q,
      reference: ref('GOOGL', 289),
      cashByChain: { robinhood: 500 },
      sizeUsd: 100,
    });
    expect(withRef[0]!.premiumBps).toBeCloseTo((289.253 / 289 - 1) * 1e4, 6);
  });

  it('accepts an injected rebalance cost and rejects mixed sides', () => {
    const q = quotes('GOOGL', 'buy', 10).filter((x) => x.chain !== 'hedera');
    const free = rankQuotes({
      quotes: q,
      cashByChain: { ethereum: 50 },
      sizeUsd: 10,
      rebalanceCost: () => 0,
    });
    expect(top(free)).toBe('base/GOOGLc'); // free moves: lowest q + gas wins, not the funded Ethereum
    expect(free[0]!.rebalanceCostUsd).toBe(0);
    expect(() =>
      rankQuotes({ quotes: [...q, ...quotes('GOOGL', 'sell', 100)], cashByChain: {}, sizeUsd: 10 }),
    ).toThrow(/mixed/);
    expect(defaultRebalanceCost('base', 'robinhood', 1000)).toBeCloseTo(2.51, 6);
  });
});
