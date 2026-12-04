import { describe, expect, it } from 'vitest';
import { buildAccepts, enabledOptions, paymentOptions } from '../../src/payments/options';

describe('payment options', () => {
  it('v1 enables Hedera USDC + HBAR only; Base is listed but disabled', () => {
    const all = paymentOptions('testnet');
    expect(all.find((o) => o.id === 'base-sepolia-usdc')?.enabled).toBe(false);
    expect(enabledOptions(all).map((o) => [o.network, o.asset])).toEqual([
      ['hedera:testnet', 'USDC'],
      ['hedera:testnet', 'HBAR'],
    ]);
    expect(enabledOptions(paymentOptions('mainnet'))[0]?.facilitatorUrl).toBe(
      'https://api.blocky402.com',
    );
  });

  it('buildAccepts excludes disabled options and prices HBAR in tinybars', () => {
    const accepts = buildAccepts(0.01, '0.0.4242', paymentOptions('testnet'));
    expect(accepts).toEqual([
      { scheme: 'exact', network: 'hedera:testnet', payTo: '0.0.4242', price: '$0.01' },
      // $0.01 / $0.25 per HBAR = 0.04 HBAR = 4_000_000 tinybars
      {
        scheme: 'exact',
        network: 'hedera:testnet',
        payTo: '0.0.4242',
        price: { asset: '0.0.0', amount: '4000000' },
      },
    ]);
  });
});
