import { describe, expect, it } from 'vitest';
import { CHAIN_KEYS, CHAINS, rpcUrlsFor } from '../src';

describe('chain registry', () => {
  it('has one config per ChainKey, keyed consistently', () => {
    expect(CHAIN_KEYS.sort()).toEqual([
      'arbitrum',
      'base',
      'ethereum',
      'hedera',
      'robinhood',
      'solana',
    ]);
    for (const key of CHAIN_KEYS) expect(CHAINS[key].key).toBe(key);
  });

  it('uses https RPC and explorer URLs', () => {
    for (const c of Object.values(CHAINS)) {
      expect(c.rpcUrls.length).toBeGreaterThan(0);
      for (const u of [...c.rpcUrls, c.explorerUrl]) expect(u).toMatch(/^https:\/\//);
    }
  });

  it('has the expected chain ids', () => {
    expect(CHAINS.ethereum.chainId).toBe(1);
    expect(CHAINS.base.chainId).toBe(8453);
    expect(CHAINS.robinhood.chainId).toBe(4663);
    expect(CHAINS.arbitrum.chainId).toBe(42161);
    expect(CHAINS.hedera.chainId).toBe(295);
    expect(CHAINS.solana.chainId).toBeNull();
  });

  it('every tradeable chain has a cash token on that chain', () => {
    for (const k of CHAIN_KEYS.filter((c) => CHAINS[c].tradeable)) {
      expect(CHAINS[k].cash?.chain).toBe(k);
    }
    expect(CHAINS.robinhood.cash?.symbol).toBe('USDG');
    expect(CHAINS.hedera.cash?.address).toBe('0.0.456858');
  });

  it('only Arbitrum (cash/vault only, WP-38) and Solana (read-only) are not tradeable', () => {
    expect(CHAIN_KEYS.filter((k) => !CHAINS[k].tradeable).sort()).toEqual(['arbitrum', 'solana']);
  });

  it('Arbitrum holds native Circle USDC and moves it over CCTP', () => {
    expect(CHAINS.arbitrum.cash).toMatchObject({
      chain: 'arbitrum',
      address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      decimals: 6,
      symbol: 'USDC',
    });
    expect(CHAINS.arbitrum.cashRail).toBe('cctp');
  });

  it('rpcUrlsFor puts an env override first', () => {
    expect(rpcUrlsFor('base')).toEqual(CHAINS.base.rpcUrls);
    expect(rpcUrlsFor('base', { RPC_URL_BASE: 'https://my.rpc' })[0]).toBe('https://my.rpc');
  });
});
