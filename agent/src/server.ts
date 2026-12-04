import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { loadApiRoutes, loadReferenceSources, loadVenues } from './registry';

export interface AppOptions {
  /** Override plugin roots (tests point these at fixtures). */
  roots?: { venues?: string; reference?: string; api?: string };
}

/** Build the HTTP app: `GET /health` plus every discovered `src/api/<name>` route. */
export async function createApp(opts: AppOptions = {}): Promise<Hono> {
  const [venues, references, routes] = await Promise.all([
    loadVenues(opts.roots?.venues),
    loadReferenceSources(opts.roots?.reference),
    loadApiRoutes(opts.roots?.api),
  ]);

  const app = new Hono();
  // Browsers call the agent directly (web app, other origins); also answers OPTIONS preflights.
  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      exposeHeaders: ['payment-required', 'x-phlux-would-charge-usd', 'x-phlux-fee-usd'],
    }),
  );
  app.get('/health', (c) =>
    c.json({
      ok: true,
      service: 'phlux-agent',
      venues: venues.map((v) => v.kind),
      references: references.map((r) => ({ id: r.id, available: r.available() })),
      routes: routes.map((r) => r.basePath),
    }),
  );
  for (const r of routes) app.route(r.basePath, r.app);
  return app;
}
