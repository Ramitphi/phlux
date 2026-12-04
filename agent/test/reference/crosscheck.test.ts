import { describe, expect, it } from 'vitest';
import type { ReferencePrice } from '@phlux/config';
import { divergenceBps, referencePrice } from '../../src/reference/crosscheck';
import type { ReferenceSource } from '../../src/types.local';

const src = (id: string, price: number | null | Error, available = true): ReferenceSource => ({
  id,
  available: () => available,
  price: async (asset) => {
    if (price instanceof Error) throw price;
    return price === null
      ? null
      : ({
          asset,
          price,
          source: id,
          updatedAt: '2026-12-02T17:00:00.000Z',
          marketOpen: true,
        } satisfies ReferencePrice);
  },
});

describe('referencePrice crosscheck', () => {
  it('computes divergence in bps relative to the primary', () => {
    expect(divergenceBps(100, 101)).toBeCloseTo(100);
    expect(divergenceBps(200, 199)).toBeCloseTo(50);
  });

  it('returns the primary price with divergence; flags above the threshold', async () => {
    const r = await referencePrice('GOOGL', [src('chainlink', 100), src('pyth', 100.5)]);
    expect(r).toMatchObject({ source: 'chainlink', price: 100, divergent: false });
    expect(r?.divergenceBps).toBeCloseTo(50);
    expect(r?.secondary).toEqual({ source: 'pyth', price: 100.5 });
    const wide = await referencePrice('GOOGL', [src('chainlink', 100), src('pyth', 102)]);
    expect(wide?.divergent).toBe(true);
    const tight = await referencePrice('GOOGL', [src('a', 100), src('b', 100.5)], {
      thresholdBps: 25,
    });
    expect(tight?.divergent).toBe(true);
  });

  it('skips unavailable/erroring sources; single source => no divergence; none => null', async () => {
    const one = await referencePrice('GOOGL', [
      src('x', new Error('rpc')),
      src('chainlink', 100),
      src('pyth', 1, false),
    ]);
    expect(one).toMatchObject({
      source: 'chainlink',
      divergenceBps: null,
      divergent: false,
      secondary: null,
    });
    expect(await referencePrice('GOOGL', [src('a', null), src('b', 1, false)])).toBeNull();
  });
});
