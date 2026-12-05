import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { paid, type PaidEnv } from '../../src/payments/middleware';
import {
  buildAccepts,
  enabledOptions,
  paymentOptions,
  type PaymentOption,
} from '../../src/payments/options';
import { decode402, paymentHeaderFor, stubEvmFacilitator, stubFacilitator } from './stub';

const EVM_PAYER = '0x1111111111111111111111111111111111111111';
const PAYTO_EVM = '0x2222222222222222222222222222222222222222';
const CDP = { CDP_API_KEY_ID: 'kid', CDP_API_KEY_SECRET: 'secret' };
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'; // @x402/evm default asset

const ids = (o: PaymentOption[]) => enabledOptions(o).map((x) => x.id);

describe('EVM payment options (config)', () => {
  it('Base mainnet turns on only with CDP keys AND an EVM payTo', () => {
    const base = ['hedera-mainnet-usdc', 'hedera-mainnet-hbar'];
    expect(ids(paymentOptions('mainnet', {}))).toEqual(base);
    expect(ids(paymentOptions('mainnet', CDP))).toEqual(base);
    expect(ids(paymentOptions('mainnet', { X402_PAYTO_EVM_ADDRESS: PAYTO_EVM }))).toEqual(base);
    expect(ids(paymentOptions('mainnet', { ...CDP, X402_PAYTO_EVM_ADDRESS: 'nope' }))).toEqual(
      base,
    );
    const on = paymentOptions('mainnet', { ...CDP, X402_PAYTO_EVM_ADDRESS: PAYTO_EVM });
    expect(enabledOptions(on).at(-1)).toMatchObject({
      id: 'base-mainnet-usdc',
      network: 'eip155:8453',
      facilitatorUrl: 'https://api.cdp.coinbase.com/platform/v2/x402',
      auth: 'cdp',
      payTo: 'evm',
    });
  });

  it('X402_EVM_NETWORKS picks networks; unknown ones stay disabled', () => {
    const opts = paymentOptions('testnet', {
      X402_EVM_NETWORKS: 'eip155:84532, eip155:999999',
      X402_PAYTO_EVM_ADDRESS: PAYTO_EVM,
    });
    expect(opts.filter((o) => o.payTo === 'evm').map((o) => [o.network, o.enabled])).toEqual([
      ['eip155:84532', true], // x402.org testnet facilitator, no key
      ['eip155:999999', false],
    ]);
  });

  it('buildAccepts uses the per-rail payTo and drops rails without one', () => {
    const opts = paymentOptions('mainnet', { ...CDP, X402_PAYTO_EVM_ADDRESS: PAYTO_EVM });
    const accepts = buildAccepts(0.01, (o) => (o.payTo === 'evm' ? PAYTO_EVM : undefined), opts);
    expect(accepts).toEqual([
      { scheme: 'exact', network: 'eip155:8453', payTo: PAYTO_EVM, price: '$0.01' },
    ]);
  });
});

describe('paid() with Hedera + Base rails', () => {
  const options = paymentOptions('testnet', { X402_PAYTO_EVM_ADDRESS: PAYTO_EVM });
  const payTo = (o: PaymentOption) => (o.payTo === 'evm' ? PAYTO_EVM : '0.0.1001');

  function appWith(p: (o: PaymentOption) => string | undefined = payTo) {
    const hedera = stubFacilitator('0.0.4242');
    const evm = stubEvmFacilitator(EVM_PAYER, ['eip155:84532']);
    const app = new Hono<PaidEnv>();
    app.get(
      '/thing',
      paid({ priceUsd: 0.01, options, facilitators: [hedera.client, evm.client], payTo: p }),
      (c) => c.json({ payer: c.get('payer'), network: c.get('payerNetwork') }),
    );
    return { app, hedera: hedera.calls, evm: evm.calls };
  }

  it('402 offers every enabled rail, each with its own payTo', async () => {
    const pr = decode402(await appWith().app.request('/thing'));
    expect(pr.accepts.map((a) => [a.network, a.payTo])).toEqual([
      ['hedera:testnet', '0.0.1001'],
      ['hedera:testnet', '0.0.1001'],
      ['eip155:84532', PAYTO_EVM],
    ]);
    expect(pr.accepts[2]).toMatchObject({ scheme: 'exact', amount: '10000' });
    expect(pr.accepts[2]!.asset).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it('EVM-only payer: payer + payerNetwork set, settled on the EVM facilitator', async () => {
    const { app, hedera, evm } = appWith();
    const pr = decode402(await app.request('/thing'));
    const res = await app.request('/thing', {
      headers: { 'payment-signature': paymentHeaderFor(pr, 'eip155:84532') },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ payer: EVM_PAYER, network: 'eip155:84532' });
    expect(evm).toEqual({ verify: 1, settle: 1 });
    expect(hedera).toEqual({ verify: 0, settle: 0 });
  });

  it('Hedera payer still works and reports hedera:testnet', async () => {
    const { app } = appWith();
    const pr = decode402(await app.request('/thing'));
    const res = await app.request('/thing', {
      headers: { 'payment-signature': paymentHeaderFor(pr, 'hedera:testnet') },
    });
    expect(await res.json()).toEqual({ payer: '0.0.4242', network: 'hedera:testnet' });
  });

  it('EVM-only deployment (no Hedera account) still serves a 402', async () => {
    const pr = decode402(
      await appWith((o) => (o.payTo === 'evm' ? PAYTO_EVM : undefined)).app.request('/thing'),
    );
    expect(pr.accepts.map((a) => a.network)).toEqual(['eip155:84532']);
  });

  it('Base mainnet accept carries USDC on Base', async () => {
    const opts = paymentOptions('mainnet', { ...CDP, X402_PAYTO_EVM_ADDRESS: PAYTO_EVM });
    const evm = stubEvmFacilitator(EVM_PAYER, ['eip155:8453']);
    const app = new Hono<PaidEnv>();
    app.get(
      '/t',
      paid({
        priceUsd: 0.25,
        options: opts.filter((o) => o.payTo === 'evm'),
        facilitators: [evm.client],
        payTo: () => PAYTO_EVM,
      }),
      (c) => c.text('ok'),
    );
    const pr = decode402(await app.request('/t'));
    expect(pr.accepts[0]).toMatchObject({ network: 'eip155:8453', amount: '250000' });
    expect(pr.accepts[0]!.asset.toLowerCase()).toBe(BASE_USDC.toLowerCase());
  });
});
