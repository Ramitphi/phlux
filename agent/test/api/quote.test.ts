import { describe, expect, it } from 'vitest';
import { createQuoteApp, route } from '../../src/api/quote';
import { paymentOptions } from '../../src/payments/options';
import { decode402, paymentHeader, stubFacilitator } from '../payments/stub';

const Q = '/?asset=googl&side=buy&notionalUsd=100';
const payment = (payTo?: string) => ({
  options: paymentOptions('testnet'),
  facilitators: [stubFacilitator('0.0.4242').client],
  payTo: () => payTo,
});

describe('GET /v1/quote', () => {
  it('is discovered at /v1/quote', () => {
    expect(route.basePath).toBe('/v1/quote');
  });

  it('rejects a bad query with 400 before asking for payment', async () => {
    const res = await createQuoteApp({ payment: payment('0.0.1001') }).request(
      '/?asset=GOOGL&side=hold',
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_query' });
  });

  it('503 when X402_PAYTO_HEDERA_ACCOUNT is unset', async () => {
    const res = await createQuoteApp({ payment: payment(undefined) }).request(Q);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'payments_not_configured' });
  });

  it('402 at the default $0.01 on Hedera only', async () => {
    const pr = decode402(await createQuoteApp({ payment: payment('0.0.1001') }).request(Q));
    expect(pr.accepts.every((a) => a.network === 'hedera:testnet')).toBe(true);
    expect(pr.accepts[0]).toMatchObject({ amount: '10000' });
  });

  it('paid request returns the mock quote with the verified payer', async () => {
    const app = createQuoteApp({ payment: payment('0.0.1001') });
    const pr = decode402(await app.request(Q));
    const res = await app.request(Q, { headers: { 'payment-signature': paymentHeader(pr) } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { venues: unknown[] };
    expect(body).toMatchObject({
      source: 'mock',
      asset: 'GOOGL',
      side: 'buy',
      notionalUsd: 100,
      paidBy: '0.0.4242',
      priceUsd: 0.01,
    });
    expect(body.venues.length).toBeGreaterThan(0);
  });
});
