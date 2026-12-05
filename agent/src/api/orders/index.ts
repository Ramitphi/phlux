// POST /v1/orders {asset, side:'buy', notionalUsd, recipient:'0.0.x'}: pay-and-deliver on Hedera via SODAX.
// Checks (caps, association, quote + policy) run before the paywall; nobody pays for a refused order.
// ORDERS_LIVE!=true → no paywall and no broadcast: the response says what it would charge and do.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { tokensFor, type DecisionRecord, type Quote, type VenueKind } from '@phlux/config';
import type { ApiRoute } from '../../types.local';
import { paid, type PaidConfig } from '../../payments';
import type { PipelineResponse } from '../../pipeline';
import {
  OrderBook,
  capError,
  orderConfig,
  orderPriceUsd,
  feeUsd,
  runOrder,
  type OrderDeps,
  type OrderRequest,
} from '../../orders';
import { decodePayment } from '../../orders/hedera';
import { liveOrderDeps } from '../../orders/live';
import type { AssociationStatus } from '../../venues/sodax';

export const orderBody = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/),
  side: z.literal('buy'),
  notionalUsd: z.number().positive(),
  recipient: z.string().regex(/^0\.0\.\d+$/, 'Hedera account id like 0.0.1234'),
});

export interface OrdersRouteDeps extends OrderDeps {
  checkAssociation(accountId: string, tokenId: string): Promise<AssociationStatus>;
  /** Pipeline restricted to SODAX on Hedera; `quote` is the executable SODAX quote, if any. */
  quote(req: OrderRequest): Promise<{ quote?: Quote; pipeline: PipelineResponse }>;
}

type Prepared = { req: OrderRequest; quote: Quote; record: DecisionRecord };
type Env = { Variables: { payer: string; priceUsd: number; prepared: Prepared } };

export function decisionRecord(
  p: PipelineResponse,
  req: OrderRequest,
  agent: string,
): DecisionRecord {
  return {
    v: 1,
    agent,
    ts: p.quotedAt,
    intent: `buy $${req.notionalUsd} ${req.asset} for ${req.recipient}`,
    reference: {
      src: p.reference?.source ?? 'none',
      px: p.reference?.price ?? 0,
      marketOpen: p.reference?.marketOpen ?? null,
    },
    quotes: p.ranked.map((r) => ({
      chain: r.chain,
      venue: r.venue as VenueKind,
      px: r.avgPrice,
      gasUsd: r.gasUsd,
      effective: r.effectivePrice ?? -1,
    })),
    decision: p.decision,
    chain: 'hedera',
    reasoning: p.reasons.join('; '),
    txHashes: [],
  };
}

const paymentHeader = (c: Context) =>
  c.req.header('payment-signature') ?? c.req.header('x-payment');

export function createOrdersApp(
  opts: { deps?: () => OrdersRouteDeps; payment?: Partial<PaidConfig>; book?: OrderBook } = {},
) {
  const book = opts.book ?? new OrderBook();
  let cached: OrdersRouteDeps | undefined;
  const deps = () => (cached ??= (opts.deps ?? liveDeps)());
  const app = new Hono<Env>();

  const prepare = async (c: Context<Env>, next: () => Promise<void>) => {
    const d = deps();
    const parsed = orderBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
    const { asset, notionalUsd, recipient } = parsed.data;
    const req: OrderRequest = { asset, notionalUsd, recipient };

    const header = paymentHeader(c);
    const prior = header ? book.get(decodePayment(header, '').txId) : undefined;
    if (prior) return c.json({ ...prior, replayed: true }, prior.status === 'failed' ? 502 : 200);

    const cap = capError(req, d.cfg, book, new Date());
    if (cap) return c.json({ error: 'order_limit', message: cap }, 400);
    const token = tokensFor(asset, 'hedera').find((t) => t.issuer === 'sodax');
    if (!token)
      return c.json({ error: 'unsupported_asset', message: `${asset} not on SODAX/Hedera` }, 400);
    const assoc = await d.checkAssociation(recipient, token.address);
    if (!assoc.ready) {
      return c.json(
        {
          error: 'token_not_associated',
          reason: assoc.reason,
          tokenId: token.address,
          message: `Associate ${recipient} with ${token.address} explicitly (TokenAssociateTransaction, or HashPack → Tokens → Associate), then retry. Auto-association slots are not enough for SODAX delivery.`,
        },
        400,
      );
    }
    const { quote, pipeline } = await d.quote(req);
    if (pipeline.decision === 'reject' || pipeline.decision === 'escalate')
      return c.json(
        { error: 'policy_refused', decision: pipeline.decision, reasons: pipeline.reasons },
        422,
      );
    if (!quote) return c.json({ error: 'no_quote', errors: pipeline.errors }, 503);
    c.set('prepared', {
      req,
      quote,
      record: decisionRecord(pipeline, req, d.agentName ?? 'phlux.eth'),
    });
    await next();
  };

  const execute = async (c: Context<Env>) => {
    const d = deps();
    const { req, quote, record } = c.get('prepared');
    const header = paymentHeader(c);
    const payment = d.cfg.live
      ? decodePayment(header!, c.get('payer'))
      : {
          payer: 'dry-run',
          txId: `dry-run:${crypto.randomUUID()}`,
          asset: 'none',
          amount: '0',
          settled: false,
        };
    const r = await runOrder(req, quote, record, payment, d, book);
    // Non-2xx → x402 does not settle, so a failed live order is never charged (authorization flow).
    return c.json(r, r.status === 'failed' ? 502 : 200);
  };

  const paywall = paid({
    priceUsd: (c) => orderPriceUsd((c.get('prepared') as Prepared).req.notionalUsd, deps().cfg),
    description: 'Buy a tokenized stock on Hedera (SODAX) and deliver it to recipient',
    ...opts.payment,
  });

  app.post(
    '/',
    prepare,
    async (c, next) => {
      const { cfg } = deps();
      if (cfg.live) return paywall(c as never, next);
      const n = c.get('prepared').req.notionalUsd;
      c.header('x-phlux-would-charge-usd', String(orderPriceUsd(n, cfg)));
      c.header('x-phlux-fee-usd', String(feeUsd(n, cfg)));
      await next();
    },
    execute,
  );
  return app;
}

/** Production deps from env, built on the first request. */
const liveDeps = (): OrdersRouteDeps => liveOrderDeps(orderConfig());

export const route: ApiRoute = {
  basePath: '/v1/orders',
  app: createOrdersApp() as unknown as Hono,
};
