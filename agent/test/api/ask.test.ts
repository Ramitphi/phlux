import { describe, expect, it } from 'vitest';
import { createAskApp, route } from '../../src/api/ask';
import { paymentOptions } from '../../src/payments/options';
import { UnknownAssetError, type AskResult } from '../../src/planner';
import { decode402, paymentHeader, stubFacilitator } from '../payments/stub';

const fake = async (): Promise<AskResult> => ({
  intent: { action: 'buy', asset: 'GOOGL', side: 'buy', notionalUsd: 50 },
  result: null,
  explanation: 'ok',
  llm: { model: null, used: false, intent: false, explain: false },
});
const payment = () => ({
  options: paymentOptions('testnet'),
  facilitators: [stubFacilitator('0.0.4242').client],
  payTo: () => '0.0.1001',
});
const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...headers },
});

describe('POST /v1/ask', () => {
  it('is discovered at /v1/ask', () => expect(route.basePath).toBe('/v1/ask'));

  it('400 on a bad body before asking for payment', async () => {
    const res = await createAskApp({ ask: fake, payment: payment() }).request(
      '/',
      post({ msg: 1 }),
    );
    expect(res.status).toBe(400);
  });

  it('402 when unpaid, at the default $0.02', async () => {
    const res = await createAskApp({ ask: fake, payment: payment() }).request(
      '/',
      post({ message: 'buy $50 of google' }),
    );
    expect(res.status).toBe(402);
    expect(decode402(res).accepts[0]).toMatchObject({ amount: '20000', network: 'hedera:testnet' });
  });

  it('paid request returns the ask() output with the payer', async () => {
    const app = createAskApp({ ask: fake, payment: payment() });
    const req = { message: 'buy $50 of google' };
    const pr = decode402(await app.request('/', post(req)));
    const res = await app.request('/', post(req, { 'payment-signature': paymentHeader(pr) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      intent: { asset: 'GOOGL' },
      paidBy: '0.0.4242',
      priceUsd: 0.02,
    });
  });

  it('unknown asset -> 422 and the payment is not settled', async () => {
    const stub = stubFacilitator('0.0.4242');
    const app = createAskApp({
      ask: async () => {
        throw new UnknownAssetError('doge', ['GOOGL']);
      },
      payment: { ...payment(), facilitators: [stub.client] },
    });
    const req = { message: 'buy doge' };
    const pr = decode402(await app.request('/', post(req)));
    const res = await app.request('/', post(req, { 'payment-signature': paymentHeader(pr) }));
    expect(res.status).toBe(422);
    expect(stub.calls.settle).toBe(0);
  });
});
