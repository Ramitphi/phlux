// POST /v1/ask {message, vault?} (x402-paid): natural language -> intent -> live quote -> explanation.
// Used by other agents and the web chat box. Served by src/planner `ask()`.
import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { loadEnv } from '../../env';
import { paid, type PaidConfig, type PaidEnv } from '../../payments';
import { ask, UnknownAssetError, type AskResult } from '../../planner';
import { defaultDeps } from '../../pipeline/defaults';

export const askBody = z.object({
  message: z.string().trim().min(1).max(500),
  vault: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, 'EVM address')
    .transform((v) => v as `0x${string}`)
    .optional(),
});
export type AskBody = z.infer<typeof askBody>;

export type AskFn = (body: AskBody) => Promise<AskResult>;

const liveAsk: AskFn = ({ message, vault }) =>
  ask(message, { pipeline: () => defaultDeps(), ...(vault ? { vault } : {}) });

export interface AskRouteOptions {
  ask?: AskFn;
  /** Overrides for the paywall (tests inject facilitators and payTo). */
  payment?: Partial<PaidConfig>;
}

export function createAskApp(opts: AskRouteOptions = {}): Hono<PaidEnv> {
  const run = opts.ask ?? liveAsk;
  const app = new Hono<PaidEnv>();
  const read = async (c: { req: { json(): Promise<unknown> } }) =>
    askBody.safeParse(await c.req.json().catch(() => null));
  app.post(
    '/',
    // Validate before charging: a malformed request never reaches the paywall.
    async (c, next) => {
      const parsed = await read(c);
      if (!parsed.success) {
        return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
      }
      await next();
    },
    paid({
      priceUsd: () => loadEnv().X402_ASK_PRICE_USD,
      description: 'Ask the Phlux agent: intent, ranked venues and an explanation',
      ...opts.payment,
    }),
    async (c) => {
      const body = askBody.parse(await c.req.json());
      try {
        const out = await run(body);
        return c.json({ ...out, paidBy: c.get('payer'), priceUsd: c.get('priceUsd') });
      } catch (err) {
        // Non-2xx: the x402 middleware does not settle, so the caller is not charged.
        if (err instanceof UnknownAssetError) {
          return c.json(
            { error: 'unknown_asset', message: err.message, supported: err.supported },
            422,
          );
        }
        throw err;
      }
    },
  );
  return app;
}

export const route: ApiRoute = { basePath: '/v1/ask', app: createAskApp() as unknown as Hono };
