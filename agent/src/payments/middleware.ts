// Reusable x402 paywall for Hono routes: `app.get('/', paid({ priceUsd: 0.01 }), handler)`.
// Flow (as in spikes/wp-26-x402): no payment -> 402 with `accepts` from PAYMENT_OPTIONS;
// payment -> facilitator /verify -> `c.get('payer')` set -> handler -> /settle on a 2xx response.
import type { Context, MiddlewareHandler } from 'hono';
import { paymentMiddleware, x402ResourceServer } from '@x402/hono';
import {
  HTTPFacilitatorClient,
  type FacilitatorClient,
  type HTTPTransportContext,
  type RouteConfig,
} from '@x402/core/server';
import type { HTTPAdapter } from '@x402/core/http';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import {
  enabledOptions,
  PAYMENT_OPTIONS,
  payToHedera,
  priceFor,
  type PaymentOption,
} from './options';

/** Context variables set by `paid()`. Use as `new Hono<PaidEnv>()`. */
export type PaidEnv = { Variables: { payer: string; priceUsd: number } };

export type VerifiedHookResult = void | { abort: true; reason: string; message?: string };

export interface PaidConfig {
  /** Fixed price in USD, or a function of the request (e.g. a % of notional). */
  priceUsd: number | ((c: Context) => number | Promise<number>);
  /** Runs after /verify, before the handler. Return `{ abort }` to refuse (nothing is settled). */
  onVerified?: (payer: string, c: Context) => VerifiedHookResult | Promise<VerifiedHookResult>;
  description?: string;
  /** Overrides (tests, future rails). Default: PAYMENT_OPTIONS, Blocky402 HTTP clients, env payTo. */
  options?: readonly PaymentOption[];
  facilitators?: FacilitatorClient[];
  payTo?: () => string | undefined;
}

// HonoAdapter keeps the Hono context in a TS-private field; we need it to pass price and payer.
const honoContext = (adapter: HTTPAdapter) => (adapter as unknown as { c: Context }).c;

function buildMiddleware(cfg: PaidConfig, payTo: string): MiddlewareHandler {
  const opts = enabledOptions(cfg.options ?? PAYMENT_OPTIONS);
  const urls = [...new Set(opts.map((o) => o.facilitatorUrl))];
  const facilitators = cfg.facilitators ?? urls.map((url) => new HTTPFacilitatorClient({ url }));

  const server = new x402ResourceServer(facilitators);
  for (const network of new Set(opts.map((o) => o.network))) {
    server.register(
      network,
      network.startsWith('hedera:') ? new ExactHederaScheme() : new ExactEvmScheme(),
    );
  }

  server.onAfterVerify(async (ctx) => {
    const http = (ctx.transportContext as HTTPTransportContext | undefined)?.request;
    const payer = ctx.result.payer;
    if (!http) return;
    const c = honoContext(http.adapter);
    if (!payer) return { abort: true, reason: 'payer_unknown' };
    c.set('payer', payer);
    return (await cfg.onVerified?.(payer, c)) ?? undefined;
  });

  const route: RouteConfig = {
    accepts: opts.map((o) => ({
      scheme: 'exact',
      network: o.network,
      payTo,
      price: (ctx) => priceFor(o, honoContext(ctx.adapter).get('priceUsd') as number),
    })),
    description: cfg.description,
    mimeType: 'application/json',
  };
  return paymentMiddleware(route, server);
}

/** Hono middleware that charges for the route it guards. 503 when no payTo account is set. */
export function paid(cfg: PaidConfig): MiddlewareHandler<PaidEnv> {
  const getPayTo = cfg.payTo ?? payToHedera;
  let cached: { payTo: string; mw: MiddlewareHandler } | undefined;

  return async (c, next) => {
    const payTo = getPayTo();
    if (!payTo) {
      return c.json(
        { error: 'payments_not_configured', message: 'X402_PAYTO_HEDERA_ACCOUNT is not set' },
        503,
      );
    }
    if (cached?.payTo !== payTo) cached = { payTo, mw: buildMiddleware(cfg, payTo) };
    const usd = typeof cfg.priceUsd === 'function' ? await cfg.priceUsd(c) : cfg.priceUsd;
    c.set('priceUsd', usd);
    return cached.mw(c, next);
  };
}
