import { describe, expect, it } from 'vitest';
import { createAgentBuyApp, route } from '../../src/api/agent-buy';
import { agentBuyPriceUsd } from '../../src/api/buy';
import { paymentOptions } from '../../src/payments/options';
import { decode402, stubFacilitator } from '../payments/stub';

const payment = (payTo?: string) => ({
  options: paymentOptions('testnet'),
  facilitators: [stubFacilitator('0.0.4242').client],
  payTo: () => payTo,
});
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const noDeps = () => {
  throw new Error('buy must not run before payment');
};
const BODY = { asset: 'GOOGL', notionalUsd: 10, chain: 'base', handle: 'agent-one' };

describe('POST /v1/agent/buy (x402)', () => {
  it('is discovered at /v1/agent/buy', () => {
    expect(route.basePath).toBe('/v1/agent/buy');
  });

  it('rejects a bad body with 400 before asking for payment', async () => {
    const app = createAgentBuyApp({ payment: payment('0.0.1001'), deps: noDeps });
    const res = await app.request('/', post({ asset: 'GOOGL' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_body' });
  });

  it('asks for the x402 service fee (402) before running the buy', async () => {
    const app = createAgentBuyApp({ payment: payment('0.0.1001'), deps: noDeps });
    const pr = decode402(await app.request('/', post(BODY)));
    expect(pr.accepts.length).toBeGreaterThan(0);
    expect(pr.accepts[0]).toMatchObject({ network: 'hedera:testnet', amount: '50000' });
  });

  it('503 when no receive address is configured', async () => {
    const app = createAgentBuyApp({ payment: payment(undefined), deps: noDeps });
    const res = await app.request('/', post(BODY));
    expect(res.status).toBe(503);
  });

  it('fee defaults to $0.05 and follows X402_BUY_PRICE_USD', () => {
    expect(agentBuyPriceUsd({})).toBe(0.05);
    expect(agentBuyPriceUsd({ X402_BUY_PRICE_USD: '0.2' })).toBe(0.2);
  });
});
