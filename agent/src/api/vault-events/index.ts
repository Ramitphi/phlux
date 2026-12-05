// Free route for the Portfolio timeline (WP-39), rate-limited per IP. UI_ENABLED=false → 404.
//   GET /v1/ui/vault-events?vault=0x…&limit=50   newest-first onchain activity of one vault
// Same base path as the ui plugin; Hono routes do not overlap (`/vault-events` is only here).
import { Hono } from 'hono';
import { z } from 'zod';
import type { Address } from 'viem';
import type { ApiRoute } from '../../types.local';
import { rateLimiter } from '../preview';
import { readVaultEvents, type ReadOptions } from './events';

type Env = Record<string, string | undefined>;

const query = z.object({
  vault: z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'expected a 0x vault address'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface VaultEventsOptions {
  env?: () => Env;
  read?: typeof readVaultEvents;
  readOptions?: Omit<ReadOptions, 'env'>;
  limit?: number;
  windowMs?: number;
  /** Per-vault response cache, so a page refresh does not re-scan every chain. Default 30s. */
  cacheMs?: number;
  now?: () => number;
}

const ipOf = (h: (name: string) => string | undefined) =>
  h('x-forwarded-for')?.split(',')[0]?.trim() || h('x-real-ip') || 'local';

export function createVaultEventsApp(opts: VaultEventsOptions = {}): Hono {
  const env = opts.env ?? (() => process.env);
  const read = opts.read ?? readVaultEvents;
  const windowMs = opts.windowMs ?? 60_000;
  const now = opts.now ?? Date.now;
  const cacheMs = opts.cacheMs ?? 30_000;
  const allow = rateLimiter(opts.limit ?? 20, windowMs, now);
  const cache = new Map<
    string,
    { at: number; data: Awaited<ReturnType<typeof readVaultEvents>> }
  >();

  const app = new Hono();
  app.get('/vault-events', async (c) => {
    if (env().UI_ENABLED?.trim().toLowerCase() === 'false') {
      return c.json({ error: 'not_found' }, 404);
    }
    const q = query.safeParse(c.req.query());
    if (!q.success) {
      return c.json({ error: 'invalid_query', issues: z.flattenError(q.error) }, 400);
    }
    const key = q.data.vault.toLowerCase();
    let hit = cache.get(key);
    if (!hit || now() - hit.at > cacheMs) {
      if (!allow(ipOf((n) => c.req.header(n)))) {
        return c.json({ error: 'rate_limited', retryAfterSec: Math.ceil(windowMs / 1000) }, 429);
      }
      const data = await read(q.data.vault as Address, { ...opts.readOptions, env: env() });
      hit = { at: now(), data };
      if (cache.size >= 500) cache.clear();
      cache.set(key, hit);
    }
    const events = hit.data.events.slice(0, q.data.limit).map((e) => {
      const { block, logIndex, ...pub } = e;
      void block;
      void logIndex;
      return pub;
    });
    return c.json({ vault: q.data.vault, chains: hit.data.chains, events });
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/ui', app: createVaultEventsApp() };
