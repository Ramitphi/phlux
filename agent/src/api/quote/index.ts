// GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=100 (x402-paid).
// Ranking (WP-13) is not wired yet: the default provider returns a clearly-labelled mock and
// reports which venue/reference plugins the registry discovered. A later PR swaps the provider.
import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { loadReferenceSources, loadVenues } from '../../registry';
import { paid, quotePriceUsd, type PaidConfig, type PaidEnv } from '../../payments';

export const quoteQuery = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/, 'ticker like GOOGL'),
  side: z.enum(['buy', 'sell']),
  notionalUsd: z.coerce.number().positive().max(1_000_000),
});
export type QuoteQuery = z.infer<typeof quoteQuery>;

export interface VenueQuoteRow {
  venue: string;
  chain: string;
  /** USD per share, fees + gas included. */
  allInPriceUsd: number;
  estShares: number;
  reasoning: string;
}

export interface QuoteResult {
  source: 'mock' | 'live';
  asset: string;
  side: 'buy' | 'sell';
  notionalUsd: number;
  quotedAt: string;
  venues: VenueQuoteRow[];
  /** Plugins the registry found (mock mode only reports them). */
  discovered?: { venues: string[]; references: string[] };
}

export interface QuoteProvider {
  quote(q: QuoteQuery): Promise<QuoteResult>;
}

/** Placeholder until venues + ranking land. Numbers are illustrative, not market data. */
export const mockQuoteProvider: QuoteProvider = {
  async quote(q) {
    const [venues, refs] = await Promise.all([loadVenues(), loadReferenceSources()]);
    const row = (venue: string, chain: string, px: number): VenueQuoteRow => ({
      venue,
      chain,
      allInPriceUsd: px,
      estShares: Number((q.notionalUsd / px).toFixed(6)),
      reasoning: 'mock: ranking not wired yet',
    });
    return {
      source: 'mock',
      asset: q.asset,
      side: q.side,
      notionalUsd: q.notionalUsd,
      quotedAt: new Date().toISOString(),
      venues: [row('uniswap', 'base', 100.0), row('sodax', 'hedera', 100.25)],
      discovered: { venues: venues.map((v) => v.kind), references: refs.map((r) => r.id) },
    };
  },
};

export interface QuoteRouteOptions {
  provider?: QuoteProvider;
  /** Overrides for the paywall (tests inject facilitators and payTo). */
  payment?: Partial<PaidConfig>;
}

export function createQuoteApp(opts: QuoteRouteOptions = {}): Hono<PaidEnv> {
  const provider = opts.provider ?? mockQuoteProvider;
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
