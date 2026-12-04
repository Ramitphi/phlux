// GET /v1/ui/portfolio?evm=0x…&hedera=0.0.x (free, no x402): balances + USD values for the web app.
// Rate-limited per IP (30/min). UI_ENABLED=false → 404.
import { Hono } from 'hono';
import { isAddress, type Address } from 'viem';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { readPortfolio, type PortfolioDeps } from '../../portfolio';
import { rateLimiter } from '../preview';

const query = z
  .object({
    evm: z
      .string()
      .trim()
      .refine((s) => isAddress(s, { strict: false }), 'EVM address like 0xabc…')
      .optional(),
    hedera: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+$/, 'Hedera account id like 0.0.1234')
      .optional(),
  })
  .refine((q) => q.evm || q.hedera, { message: 'pass evm and/or hedera' });

export interface PortfolioOptions {
  deps?: () => PortfolioDeps;
  enabled?: () => boolean;
  limit?: number;
  windowMs?: number;
}

export function createPortfolioApp(opts: PortfolioOptions = {}): Hono {
  const enabled = opts.enabled ?? (() => process.env.UI_ENABLED?.trim().toLowerCase() !== 'false');
  const allow = rateLimiter(opts.limit ?? 30, opts.windowMs ?? 60_000);
  const app = new Hono();
  app.get('/', async (c) => {
    if (!enabled()) return c.json({ error: 'not_found' }, 404);
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'local';
    if (!allow(ip)) return c.json({ error: 'rate_limited', retryAfterSec: 60 }, 429);
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: 'invalid_query', issues: z.flattenError(parsed.error) }, 400);
    }
    const { evm, hedera } = parsed.data;
    const result = await readPortfolio(
      { evm: evm as Address | undefined, hedera },
      opts.deps?.() ?? {},
    );
    return c.json(result);
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/ui/portfolio', app: createPortfolioApp() };
