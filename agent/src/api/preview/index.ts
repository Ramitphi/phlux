// GET /v1/preview/quote?asset&side&notionalUsd (free, no x402): the live pipeline for browsers and
// the web app. Capped at $100, never logs to HCS, rate-limited per IP. PREVIEW_ENABLED=false → 404.
import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { quotePipeline, type PipelineDeps } from '../../pipeline';
import { defaultDeps } from '../../pipeline/defaults';

export const PREVIEW_MAX_NOTIONAL_USD = 100;
// Own schema, not quote's: importing ../quote here would cycle through the generated registry.
const previewQuery = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/, 'ticker like GOOGL'),
  side: z.enum(['buy', 'sell']),
  notionalUsd: z.coerce.number().positive().max(PREVIEW_MAX_NOTIONAL_USD),
});

/** Fixed-window counter per key. In-memory: per instance, reset on cold start. */
export function rateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { start: number; n: number }>();
  return (key: string): boolean => {
    const t = now();
    const h = hits.get(key);
    if (!h || t - h.start >= windowMs) {
      if (hits.size > 10_000) hits.clear();
      hits.set(key, { start: t, n: 1 });
      return true;
    }
    return ++h.n <= limit;
  };
}

export interface PreviewOptions {
  deps?: () => PipelineDeps;
  enabled?: () => boolean;
  limit?: number;
  windowMs?: number;
}

export function createPreviewApp(opts: PreviewOptions = {}): Hono {
  const enabled =
    opts.enabled ?? (() => process.env.PREVIEW_ENABLED?.trim().toLowerCase() !== 'false');
  const allow = rateLimiter(opts.limit ?? 10, opts.windowMs ?? 60_000);
  const app = new Hono();
  app.get('/quote', async (c) => {
    if (!enabled()) return c.json({ error: 'not_found' }, 404);
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'local';
    if (!allow(ip)) return c.json({ error: 'rate_limited', retryAfterSec: 60 }, 429);
    const parsed = previewQuery.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: 'invalid_query', issues: z.flattenError(parsed.error) }, 400);
    }
    // No HCS logger: previews are free and must not spend Hedera fees or pollute the log.
    const deps = { ...(opts.deps ?? defaultDeps)(), hcs: undefined };
    const result = await quotePipeline(parsed.data, deps);
    return c.json({ ...result, preview: true });
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/preview', app: createPreviewApp() };
