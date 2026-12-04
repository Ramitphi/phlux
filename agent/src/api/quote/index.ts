// GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=50[&vault=0x…] (x402-paid).
// Served by the live pipeline (src/pipeline): venues → reference → ranking → policy → HCS log.
import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { paid, quotePriceUsd, type PaidConfig, type PaidEnv } from '../../payments';
import { quotePipeline, type PipelineDeps, type PipelineResponse } from '../../pipeline';
import { defaultDeps } from '../../pipeline/defaults';

export const quoteQuery = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/, 'ticker like GOOGL'),
  side: z.enum(['buy', 'sell']),
  notionalUsd: z.coerce.number().positive().max(1_000_000),
  vault: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, 'EVM address')
    .transform((v) => v as `0x${string}`)
    .optional(),
});
export type QuoteQuery = z.infer<typeof quoteQuery>;
export type QuoteResult = PipelineResponse;

export interface QuoteProvider {
  quote(q: QuoteQuery): Promise<QuoteResult>;
}

/** Live provider; deps are injectable for tests, else built from env on first use. */
export function pipelineProvider(deps?: PipelineDeps): QuoteProvider {
  return { quote: (q) => quotePipeline(q, deps ?? defaultDeps()) };
}

export interface QuoteRouteOptions {
  provider?: QuoteProvider;
  /** Overrides for the paywall (tests inject facilitators and payTo). */
  payment?: Partial<PaidConfig>;
}

export function createQuoteApp(opts: QuoteRouteOptions = {}): Hono<PaidEnv> {
  const provider = opts.provider ?? pipelineProvider();
  const app = new Hono<PaidEnv>();
  app.get(
    '/',
    // Validate before charging: a malformed request never reaches the paywall.
    async (c, next) => {
      const parsed = quoteQuery.safeParse(c.req.query());
      if (!parsed.success) {
        return c.json({ error: 'invalid_query', issues: z.flattenError(parsed.error) }, 400);
      }
      await next();
    },
    paid({
      priceUsd: () => quotePriceUsd(),
      description: 'Ranked venues for a tokenized-stock order',
      ...opts.payment,
    }),
    async (c) => {
      const q = quoteQuery.parse(c.req.query());
      const result = await provider.quote(q);
      return c.json({ ...result, paidBy: c.get('payer'), priceUsd: c.get('priceUsd') });
    },
  );
  return app;
}

export const route: ApiRoute = { basePath: '/v1/quote', app: createQuoteApp() as unknown as Hono };
