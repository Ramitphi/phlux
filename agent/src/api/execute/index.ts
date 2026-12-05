// POST /v1/execute: operator-only trade execution through the user's vault (WP-17).
// Auth: `Authorization: Bearer <ADMIN_TOKEN>` (constant-time compare). Unset ADMIN_TOKEN = route disabled.
// Dry run by default; see src/executor for the live-broadcast gates.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { tokensFor, type ChainKey } from '@phlux/config';
import type { ApiRoute } from '../../types.local';
import {
  executeTrade,
  ExecutorError,
  type ExecuteRequest,
  type ExecuteResult,
} from '../../executor';

export const executeBody = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/),
  chain: z.enum(['ethereum', 'base', 'robinhood']),
  side: z.enum(['buy', 'sell']),
  notionalUsd: z.number().positive().max(1_000_000),
  vault: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .transform((v) => v as `0x${string}`),
  /** Base units of tokenIn; required for sells. */
  amountIn: z.string().regex(/^\d+$/).optional(),
  /** Picks among several issuer tokens on the chain; default the first. */
  tokenAddress: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .optional(),
  slippageBps: z.number().int().min(0).max(1_000).default(50),
  dryRun: z.boolean().default(true),
});

const digest = (s: string) => createHash('sha256').update(s).digest();
/** Constant-time: hashes equalise lengths so timingSafeEqual never throws or leaks the length. */
export function bearerOk(header: string | undefined, token: string | undefined): boolean {
  if (!token || !header?.startsWith('Bearer ')) return false;
  return timingSafeEqual(digest(header.slice(7)), digest(token));
}

export interface ExecuteRouteOptions {
  execute?: (req: ExecuteRequest) => Promise<ExecuteResult>;
  adminToken?: () => string | undefined;
}

export function createExecuteApp(opts: ExecuteRouteOptions = {}): Hono {
  const run = opts.execute ?? ((r) => executeTrade(r));
  const adminToken = opts.adminToken ?? (() => process.env.ADMIN_TOKEN);
  const app = new Hono();
  app.post('/', async (c) => {
    const admin = adminToken();
    if (!admin) return c.json({ error: 'disabled', detail: 'ADMIN_TOKEN is not set' }, 503);
    if (!bearerOk(c.req.header('authorization'), admin))
      return c.json({ error: 'unauthorized' }, 401);
    const parsed = executeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
    const b = parsed.data;
    const tokens = tokensFor(b.asset, b.chain as ChainKey);
    const token = b.tokenAddress
      ? tokens.find((t) => t.address.toLowerCase() === b.tokenAddress!.toLowerCase())
      : tokens[0];
    if (!token) return c.json({ error: 'unknown_token', detail: `${b.asset} on ${b.chain}` }, 400);
    if (b.side === 'sell' && !b.amountIn)
      return c.json({ error: 'invalid_body', detail: 'sell needs amountIn' }, 400);
    try {
      const { vault, chain, side, notionalUsd, amountIn, slippageBps, dryRun } = b;
      const req = { vault, chain, side, notionalUsd, amountIn, slippageBps, dryRun, token };
      return c.json(await run(req));
    } catch (err) {
      if (err instanceof ExecutorError)
        return c.json({ error: err.code, detail: err.message }, 422);
      return c.json({ error: 'execute_failed', detail: (err as Error).message }, 502);
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/execute', app: createExecuteApp() };
