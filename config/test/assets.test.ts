import { describe, expect, it } from 'vitest';
import { ASSETS, tokensFor, type Asset } from '../src';

const fixture: Asset[] = [
  {
    symbol: 'GOOGL',
    name: 'Alphabet Class A',
    tokens: [
      {
        chain: 'ethereum',
        address: '0x01',
        decimals: 18,
        symbol: 'GOOGLon',
        asset: 'GOOGL',
        issuer: 'ondo',
        source: 'https://example.test',
      },
      {
        chain: 'bnb',
        address: '0x02',
        decimals: 18,
        symbol: 'GOOGLon',
        asset: 'GOOGL',
        issuer: 'ondo',
        source: 'https://example.test',
      },
    ],
  },
];

describe('tokensFor', () => {
  it('returns tokens for the asset on the given chain, case-insensitively', () => {
    const t = tokensFor('googl', 'bnb', fixture);
    expect(t).toHaveLength(1);
    expect(t[0]?.address).toBe('0x02');
  });

  it('returns [] for unknown asset or chain', () => {
    expect(tokensFor('AAPL', 'bnb', fixture)).toEqual([]);
    expect(tokensFor('GOOGL', 'base', fixture)).toEqual([]);
  });

  it('default registry starts empty', () => {
    expect(ASSETS).toEqual([]);
    expect(tokensFor('GOOGL', 'ethereum')).toEqual([]);
  });
});
