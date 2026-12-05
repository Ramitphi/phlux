import { describe, expect, it, vi } from 'vitest';
import { buildAccepts, enabledOptions, hbarUsd, paymentOptions } from '../../src/payments/options';

describe('payment options', () => {
  it('without EVM env: Hedera USDC + HBAR only; Base is listed but disabled', () => {
    const all = paymentOptions('testnet', {});
    expect(all.find((o) => o.id === 'base-sepolia-usdc')?.enabled).toBe(false);
    expect(enabledOptions(all).map((o) => [o.network, o.asset])).toEqual([
      ['hedera:testnet', 'USDC'],
      ['hedera:testnet', 'HBAR'],
    ]);
    expect(enabledOptions(paymentOptions('mainnet', {}))[0]?.facilitatorUrl).toBe(
      'https://api.blocky402.com',
    );
  });

  it('buildAccepts excludes disabled options and prices HBAR in tinybars', () => {
    const accepts = buildAccepts(0.01, '0.0.4242', paymentOptions('testnet', {}));
    expect(accepts).toEqual([
      { scheme: 'exact', network: 'hedera:testnet', payTo: '0.0.4242', price: '$0.01' },
      // $0.01 / $0.048 per HBAR = 0.2083… HBAR = 20_833_334 tinybars (rounded up)
      {
        scheme: 'exact',
        network: 'hedera:testnet',
        payTo: '0.0.4242',
        price: { asset: '0.0.0', amount: '20833334' },
      },
    ]);
  });
});

describe('hbarUsd', () => {
  it('defaults to 0.048 and honours X402_HBAR_USD', () => {
    expect(hbarUsd()).toBe(0.048);
    vi.stubEnv('X402_HBAR_USD', '0.1');
    try {
      expect(hbarUsd()).toBe(0.1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
