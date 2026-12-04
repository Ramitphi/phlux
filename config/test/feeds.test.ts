import { describe, expect, it } from 'vitest';
import { ASSETS, CHAINLINK_FEEDS, PYTH_FEEDS, feedsFor } from '../src';

describe('feeds', () => {
  it('every v1 asset has a regular and a 24/7 Pyth feed', () => {
    for (const a of ASSETS) {
      expect(
        feedsFor(a.symbol)
          .pyth.map((f) => f.hours)
          .sort(),
      ).toEqual(['24/7', 'regular']);
    }
    for (const f of PYTH_FEEDS) {
      expect(f.id).toMatch(/^0x[0-9a-f]{64}$/);
      expect(f.source).toContain(`query=${f.asset}`);
    }
  });

  it('every v1 asset has at least one Chainlink feed', () => {
    for (const a of ASSETS) expect(feedsFor(a.symbol).chainlink.length).toBeGreaterThan(0);
  });

  it('Chainlink entries are well-formed', () => {
    for (const f of CHAINLINK_FEEDS) {
      expect(f.proxy).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(f.source).toMatch(/^https:\/\/data\.chain\.link\/feeds\//);
      expect(f.issuer !== undefined).toBe(f.priceType === 'token');
    }
  });

  it('feedsFor is case-insensitive and knows the AAPL gap on Ethereum', () => {
    const { chainlink } = feedsFor('aapl');
    expect(chainlink.map((f) => f.chain)).toEqual(['base']);
    expect(feedsFor('GOOGL').chainlink.find((f) => f.chain === 'ethereum')?.priceType).toBe(
      'underlying',
    );
    expect(feedsFor('XYZ')).toEqual({ chainlink: [], pyth: [] });
  });
});
