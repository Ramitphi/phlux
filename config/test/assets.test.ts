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
        chain: 'base',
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
    const t = tokensFor('googl', 'base', fixture);
    expect(t).toHaveLength(1);
    expect(t[0]?.address).toBe('0x02');
  });

  it('returns [] for unknown asset or chain', () => {
    expect(tokensFor('AAPL', 'base', fixture)).toEqual([]);
    expect(tokensFor('GOOGL', 'robinhood', fixture)).toEqual([]);
  });

  it('default registry has the four v1 stocks with one token per issuer and chain', () => {
    expect(ASSETS.map((a) => a.symbol)).toEqual(['GOOGL', 'AAPL', 'NVDA', 'TSLA']);
    for (const a of ASSETS) {
      const keys = a.tokens.map((t) => `${t.issuer}:${t.chain}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.sort()).toEqual([
        'coinbase:base',
        'ondo:ethereum',
        'ondo:robinhood',
        'robinhood:robinhood',
        'sodax:hedera',
      ]);
    }
  });

  it('every token is well-formed and sourced', () => {
    for (const a of ASSETS) {
      for (const t of a.tokens) {
        expect(t.asset).toBe(a.symbol);
        expect(t.source).toMatch(/^https:\/\//);
        if (t.chain === 'hedera') expect(t.address).toMatch(/^0\.0\.\d+$/);
        else expect(t.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
      }
    }
  });

  it('uses issuer-specific decimals', () => {
    expect(tokensFor('GOOGL', 'base')[0]?.decimals).toBe(8);
    expect(tokensFor('GOOGL', 'hedera')[0]?.address).toBe('0.0.10880462');
    expect(tokensFor('GOOGL', 'ethereum')[0]?.decimals).toBe(18);
    expect(
      tokensFor('GOOGL', 'robinhood')
        .map((t) => t.issuer)
        .sort(),
    ).toEqual(['ondo', 'robinhood']);
  });
});
