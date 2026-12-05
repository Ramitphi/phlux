import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { paid, type PaidConfig, type PaidEnv } from '../../src/payments/middleware';
import { paymentOptions } from '../../src/payments/options';
import { decode402, paymentHeader, stubFacilitator } from './stub';

const PAYER = '0.0.4242';
const options = paymentOptions('testnet', {});

function appWith(cfg: Partial<PaidConfig> = {}, payer = PAYER) {
  const stub = stubFacilitator(payer);
  const app = new Hono<PaidEnv>();
  app.get(
    '/thing',
    paid({ priceUsd: 0.01, options, facilitators: [stub.client], payTo: () => '0.0.1001', ...cfg }),
    (c) => c.json({ payer: c.get('payer') }),
  );
  return { app, calls: stub.calls };
}

describe('paid()', () => {
  it('unpaid -> 402 with Hedera-only accepts (disabled Base excluded)', async () => {
    const { app } = appWith();
    const res = await app.request('/thing');
    expect(res.status).toBe(402);
    const pr = decode402(res);
    expect(pr.x402Version).toBe(2);
    expect(pr.accepts.map((a) => a.network)).toEqual(['hedera:testnet', 'hedera:testnet']);
    const [usdc, hbar] = pr.accepts;
    expect(usdc).toMatchObject({ scheme: 'exact', amount: '10000', payTo: '0.0.1001' });
    expect(usdc!.asset).toMatch(/^0\.0\.\d+$/);
    expect(usdc!.extra.feePayer).toBe('0.0.7162784'); // from recorded /supported
    expect(hbar).toMatchObject({ asset: '0.0.0', amount: '20833334' });
  });

  it('dynamic price is evaluated per request', async () => {
    const { app } = appWith({ priceUsd: (c) => Number(c.req.query('usd')) });
    const pr = decode402(await app.request('/thing?usd=0.5'));
    expect(pr.accepts[0]).toMatchObject({ amount: '500000' });
  });

  it('payTo missing -> 503 payments_not_configured', async () => {
    const { app } = appWith({ payTo: () => undefined });
    const res = await app.request('/thing');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'payments_not_configured' });
  });

  it("sets c.get('payer') after verify, calls onVerified, then settles", async () => {
    const seen: string[] = [];
    const { app, calls } = appWith({ onVerified: (p) => void seen.push(p) });
    const pr = decode402(await app.request('/thing'));
    const res = await app.request('/thing', {
      headers: { 'payment-signature': paymentHeader(pr) },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ payer: PAYER });
    expect(seen).toEqual([PAYER]);
    expect(calls).toEqual({ verify: 1, settle: 1 });
    expect(res.headers.get('payment-response')).toBeTruthy();
  });

  it('onVerified abort refuses the request and settles nothing', async () => {
    const { app, calls } = appWith({
      onVerified: () => ({ abort: true, reason: 'payer_not_vault_owner' }),
    });
    const pr = decode402(await app.request('/thing'));
    const res = await app.request('/thing', {
      headers: { 'payment-signature': paymentHeader(pr) },
    });
    expect(res.status).toBe(402);
    expect(calls.settle).toBe(0);
  });
});
