import { describe, expect, it, vi } from 'vitest';
import type { DecisionRecord, Quote } from '@phlux/config';
import { createOrdersApp, route, type OrdersRouteDeps } from '../../src/api/orders';
import { OrderBook, feeUsd, orderConfig, orderPriceUsd, runOrder } from '../../src/orders';
import type { PipelineResponse } from '../../src/pipeline';
import { paymentOptions } from '../../src/payments/options';
import { decode402, paymentHeader, stubFacilitator } from '../payments/stub';

const quote: Quote = {
  venue: 'sodax',
  chain: 'hedera',
  token: {
    chain: 'hedera',
    address: '0.0.10880462',
    decimals: 8,
    symbol: 'GOOGL',
    asset: 'GOOGL',
    issuer: 'sodax',
    source: 'test',
  },
  side: 'buy',
  amountIn: '1',
  amountOut: '1',
  avgPrice: 300,
  gasUsd: 0.01,
  quotedAt: '2026-12-04T00:00:00Z',
};
const pipeline = (decision: PipelineResponse['decision']): PipelineResponse => ({
  source: 'live',
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 10,
  reference: null,
  ranked: [],
  decision,
  reasons: [`decision: ${decision}`],
  errors: [],
  hcs: { status: 'skipped' },
  quotedAt: '2026-12-04T00:00:00.000Z',
});

function setup(
  o: { live?: boolean; ready?: boolean; decision?: 'execute' | 'reject'; fail?: boolean } = {},
) {
  const cfg = { ...orderConfig({ HEDERA_NETWORK: 'testnet' }), live: o.live ?? false };
  const deps: OrdersRouteDeps = {
    cfg,
    checkAssociation: vi.fn(async () =>
      o.ready === false
        ? { ready: false as const, reason: 'not_associated' as const }
        : { ready: true as const, balance: '0' },
    ),
    quote: vi.fn(async () => ({ quote, pipeline: pipeline(o.decision ?? 'execute') })),
    execute: vi.fn(async () => {
      if (o.fail) throw new Error('sodax relay down');
      return { txIds: o.live ? ['0xabc'] : [] };
    }),
    refund: vi.fn(async () => '0.0.9@1.2'),
    publish: vi.fn(async () => undefined),
  };
  const stub = stubFacilitator('0.0.4242');
  const app = createOrdersApp({
    deps: () => deps,
    payment: {
      options: paymentOptions('testnet'),
      facilitators: [stub.client],
      payTo: () => '0.0.1001',
    },
  });
  return { app, deps, calls: stub.calls };
}

const body = { asset: 'googl', side: 'buy', notionalUsd: 10, recipient: '0.0.777' };
const post = (app: ReturnType<typeof setup>['app'], headers: Record<string, string> = {}) =>
  app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('POST /v1/orders', () => {
  it('is discovered at /v1/orders', () => expect(route.basePath).toBe('/v1/orders'));

  it('400 token_not_associated before any payment', async () => {
    const { app, deps } = setup({ live: true, ready: false });
    const res = await post(app);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: 'token_not_associated',
      tokenId: '0.0.10880462',
    });
    expect(deps.quote).not.toHaveBeenCalled();
  });

  it('422 when the policy rejects', async () => {
    const { app, deps } = setup({ live: true, decision: 'reject' });
    const res = await post(app);
    expect(res.status).toBe(422);
    expect(deps.execute).not.toHaveBeenCalled();
  });

  it('dryRun (ORDERS_LIVE unset): no paywall, returns what it would do', async () => {
    const { app, deps, calls } = setup();
    const res = await post(app);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-phlux-would-charge-usd')).toBe('10.05');
    expect(await res.json()).toMatchObject({
      status: 'dry-run',
      dryRun: true,
      order: { feeUsd: 0.05 },
    });
    expect(deps.execute).toHaveBeenCalledWith(quote, '0.0.777', true);
    expect(calls.settle).toBe(0);
  });

  it('defaults to Hedera mainnet; only an explicit testnet gives testnet', () => {
    expect(orderConfig({}).network).toBe('mainnet');
    expect(orderConfig({ HEDERA_NETWORK: 'mainnet' }).network).toBe('mainnet');
    expect(orderConfig({ HEDERA_NETWORK: 'testnet' }).network).toBe('testnet');
    expect(orderConfig({ HEDERA_NETWORK: 'previewnet' }).network).toBe('mainnet');
  });

  it('price = notional + fee (50 bps, min $0.05) in the 402', async () => {
    expect(feeUsd(25, orderConfig({}))).toBe(0.13);
    expect(orderPriceUsd(10, orderConfig({}))).toBe(10.05);
    const pr = decode402(await post(setup({ live: true }).app));
    expect(pr.accepts.find((a) => a.asset === '0.0.429274')).toMatchObject({ amount: '10050000' });
  });

  it('live: pays, executes, logs decision + revenue/cost, settles; replay is idempotent', async () => {
    const { app, deps, calls } = setup({ live: true });
    const header = paymentHeader(decode402(await post(app)));
    const res = await post(app, { 'payment-signature': header });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'filled',
      payment: { payer: '0.0.4242' },
      links: ['https://hashscan.io/testnet/transaction/0xabc'],
    });
    const kinds = vi
      .mocked(deps.publish)
      .mock.calls.map(([m]) => ('type' in m ? m.type : m.decision));
    expect(kinds).toEqual(['execute', 'revenue', 'cost']);
    const again = await post(app, { 'payment-signature': header });
    expect(await again.json()).toMatchObject({ status: 'filled', replayed: true });
    expect(deps.execute).toHaveBeenCalledTimes(1);
    expect(calls.settle).toBe(1);
  });

  it('live failure (authorization flow): 502 and nothing is settled', async () => {
    const { app, deps, calls } = setup({ live: true, fail: true });
    const header = paymentHeader(decode402(await post(app)));
    const res = await post(app, { 'payment-signature': header });
    expect(res.status).toBe(502);
    expect(calls.settle).toBe(0);
    expect(deps.refund).not.toHaveBeenCalled();
  });
});

describe('runOrder', () => {
  it('refunds the payer when execution fails after settlement', async () => {
    const { deps } = setup({ live: true, fail: true });
    const payment = {
      payer: '0.0.4242',
      txId: '0.0.4242@1.1',
      asset: '0.0.0',
      amount: '4020000000',
      settled: true,
    };
    const rec: DecisionRecord = {
      v: 1,
      agent: 'a',
      ts: quote.quotedAt,
      intent: 'x',
      reference: { src: 'none', px: 0, marketOpen: null },
      quotes: [],
      decision: 'execute',
      reasoning: 'r',
      txHashes: [],
    };
    const r = await runOrder(
      { asset: 'GOOGL', notionalUsd: 10, recipient: '0.0.777' },
      quote,
      rec,
      payment,
      deps,
      new OrderBook(),
    );
    expect(deps.refund).toHaveBeenCalledWith(payment);
    expect(r).toMatchObject({
      status: 'refunded',
      refundTxId: '0.0.9@1.2',
      links: ['https://hashscan.io/testnet/transaction/0.0.9@1.2'],
    });
  });
});
