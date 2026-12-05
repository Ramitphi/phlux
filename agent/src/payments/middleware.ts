// Reusable x402 paywall for Hono routes: `app.get('/', paid({ priceUsd: 0.01 }), handler)`.
// Flow (as in spikes/wp-26-x402): no payment -> 402 with `accepts` from PAYMENT_OPTIONS;
// payment -> facilitator /verify -> `c.get('payer')` + `c.get('payerNetwork')` set -> handler ->
// /settle on a 2xx response. Rails: Hedera (Blocky402) and EVM USDC (Base via CDP), per options.ts.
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
import { cdpAuthHeaders } from './cdp';
import {
  cdpKey,
  enabledOptions,
  PAYMENT_OPTIONS,
  payToFor,
  priceFor,
  type PaymentOption,
} from './options';

/**
 * Context variables set by `paid()`. Use as `new Hono<PaidEnv>()`.
 * `payer` is a Hedera account id (0.0.x) or an EVM address (0x…); `payerNetwork` is the CAIP-2
 * network it paid on (e.g. `hedera:mainnet`, `eip155:8453`).
 */
export type PaidEnv = { Variables: { payer: string; payerNetwork: string; priceUsd: number } };

export type VerifiedHookResult = void | { abort: true; reason: string; message?: string };

export interface PaidConfig {
  /** Fixed price in USD, or a function of the request (e.g. a % of notional). */
  priceUsd: number | ((c: Context) => number | Promise<number>);
  /** Runs after /verify, before the handler. Return `{ abort }` to refuse (nothing is settled). */
  onVerified?: (payer: string, c: Context) => VerifiedHookResult | Promise<VerifiedHookResult>;
  description?: string;
  /** Overrides (tests). Default: PAYMENT_OPTIONS, one HTTP client per facilitator, env payTo. */
  options?: readonly PaymentOption[];
  facilitators?: FacilitatorClient[];
  /** Receive address per rail; a rail with none is not offered. Default: `payToFor`. */
  payTo?: (opt: PaymentOption) => string | undefined;
}

/** One HTTP client per facilitator URL; CDP gets a fresh API-key JWT per call. */
export function facilitatorClients(opts: readonly PaymentOption[]): FacilitatorClient[] {
  const byUrl = new Map(opts.map((o) => [o.facilitatorUrl, o]));
  return [...byUrl.values()].map((o) => {
    const key = o.auth === 'cdp' ? cdpKey() : undefined;
    const url = o.facilitatorUrl;
    return new HTTPFacilitatorClient(
      key ? { url, createAuthHeaders: cdpAuthHeaders(key, url) } : { url },
    );
  });
}

type Rail = { opt: PaymentOption; payTo: string };

// HonoAdapter keeps the Hono context in a TS-private field; we need it to pass price and payer.
const honoContext = (adapter: HTTPAdapter) => (adapter as unknown as { c: Context }).c;

function buildMiddleware(cfg: PaidConfig, rails: Rail[]): MiddlewareHandler {
  const opts = rails.map((r) => r.opt);
  const facilitators = cfg.facilitators ?? facilitatorClients(opts);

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
    c.set('payerNetwork', ctx.requirements.network);
    return (await cfg.onVerified?.(payer, c)) ?? undefined;
  });

  const route: RouteConfig = {
    accepts: rails.map(({ opt: o, payTo }) => ({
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

/** Hono middleware that charges for the route it guards. 503 when no rail has a payTo address. */
export function paid(cfg: PaidConfig): MiddlewareHandler<PaidEnv> {
  const getPayTo = cfg.payTo ?? payToFor;
  let cached: { key: string; mw: MiddlewareHandler } | undefined;

  return async (c, next) => {
    const rails = enabledOptions(cfg.options ?? PAYMENT_OPTIONS).flatMap((opt) => {
      const payTo = getPayTo(opt);
      return payTo ? [{ opt, payTo }] : [];
    });
    if (rails.length === 0) {
      return c.json(
        {
          error: 'payments_not_configured',
          message: 'Set X402_PAYTO_HEDERA_ACCOUNT and/or X402_PAYTO_EVM_ADDRESS',
        },
        503,
      );
    }
    const key = rails.map((r) => `${r.opt.id}=${r.payTo}`).join(',');
    if (cached?.key !== key) cached = { key, mw: buildMiddleware(cfg, rails) };
    const usd = typeof cfg.priceUsd === 'function' ? await cfg.priceUsd(c) : cfg.priceUsd;
    c.set('priceUsd', usd);
    return cached.mw(c, next);
  };
}
