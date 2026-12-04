import { describe, expect, it } from 'vitest';
import type { ChainKey } from '@phlux/config';
import { createQuoteApp, pipelineProvider, route } from '../../src/api/quote';
import { paymentOptions } from '../../src/payments/options';
import { decode402, paymentHeader, stubFacilitator } from '../payments/stub';

const Q = '/?asset=googl&side=buy&notionalUsd=100';
// Fake venue + reference: the route test stays offline.
const provider = pipelineProvider({
  venues: async () => [
    {
      kind: 'uniswap',
      supports: (c: ChainKey) => c === 'base',
      quote: async (r) => ({
        venue: 'uniswap',
        chain: r.token.chain,
        token: r.token,
        side: r.side,
        amountIn: r.amountIn,
        amountOut: '1',
        avgPrice: 300,
        gasUsd: 0.01,
        quotedAt: new Date().toISOString(),
      }),
    },
  ],
  references: async () => [],
});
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
    const res = await createQuoteApp({ provider, payment: payment('0.0.1001') }).request(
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
    const pr = decode402(
      await createQuoteApp({ provider, payment: payment('0.0.1001') }).request(Q),
    );
    expect(pr.accepts.every((a) => a.network === 'hedera:testnet')).toBe(true);
    expect(pr.accepts[0]).toMatchObject({ amount: '10000' });
  });

  it('paid request returns live ranked venues with the verified payer', async () => {
    const app = createQuoteApp({ provider, payment: payment('0.0.1001') });
    const pr = decode402(await app.request(Q));
    const res = await app.request(Q, { headers: { 'payment-signature': paymentHeader(pr) } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ranked: { venue: string; chain: string }[] };
    expect(body).toMatchObject({
      source: 'live',
      asset: 'GOOGL',
      side: 'buy',
      notionalUsd: 100,
      paidBy: '0.0.4242',
      priceUsd: 0.01,
    });
    expect(body.ranked[0]).toMatchObject({ venue: 'uniswap', chain: 'base' });
  });
});
