// POST /admin/hedera/buy {asset, notionalUsd} (WP-51): ADMIN_TOKEN-gated Hedera DeFi action.
// Live by default (HEDERA_ACTION_LIVE=false is the kill switch); ≤ HEDERA_ACTION_MAX_USD; ≤ 3 live calls/day/instance.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { tokensFor } from '@phlux/config';
import type { ApiRoute } from '../../types.local';
import { tokenMatches } from '../admin';
import {
  CallBudget,
  actionConfig,
  runHederaAction,
  type ActionConfig,
  type ActionDeps,
  type ActionResult,
} from '../../orders/hedera-action';
import { liveActionDeps } from '../../orders/hedera-action-live';

type Vars = Record<string, string | undefined>;

const body = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/)
    .default('GOOGL'),
  notionalUsd: z.number().positive(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export interface HederaActionOptions {
  env?: () => Vars;
  deps?: (cfg: ActionConfig, env: Vars) => ActionDeps;
  now?: () => Date;
}

export function createHederaActionApp(opts: HederaActionOptions = {}): Hono {
  const rawEnv = opts.env ?? (() => process.env);
  const makeDeps = opts.deps ?? liveActionDeps;
  const now = opts.now ?? (() => new Date());
  const budget = new CallBudget(3);
  const done = new Map<string, ActionResult>();
  const app = new Hono();

  const authFail = (c: Context, vars: Vars) => {
    const expected = vars.ADMIN_TOKEN?.trim();
    if (!expected) return c.json({ error: 'admin_token_required' }, 403);
    const m = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '');
    if (!m || !tokenMatches(m[1]!.trim(), expected)) return c.json({ error: 'unauthorized' }, 401);
    return null;
  };

  app.post('/buy', async (c) => {
    const vars = rawEnv();
    const denied = authFail(c, vars);
    if (denied) return denied;
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
    const { asset, notionalUsd } = parsed.data;
    const key = c.req.header('idempotency-key') ?? parsed.data.idempotencyKey;
    const prior = key ? done.get(key) : undefined;
    if (prior) return c.json({ ...prior, replayed: true });

    const cfg = actionConfig(vars);
    if (notionalUsd > cfg.maxUsd)
      return c.json(
        { error: 'over_cap', message: `max $${cfg.maxUsd} (HEDERA_ACTION_MAX_USD)` },
        400,
      );
    if (notionalUsd < 2) return c.json({ error: 'under_min', message: 'SODAX minimum is $2' }, 400);
    if (!cfg.accountId)
      return c.json({ error: 'hedera_credentials_missing', need: ['HEDERA_ACCOUNT_ID'] }, 503);
    if (cfg.live && !vars.HEDERA_PRIVATE_KEY?.trim())
      return c.json({ error: 'hedera_credentials_missing', need: ['HEDERA_PRIVATE_KEY'] }, 503);
    const token = tokensFor(asset, 'hedera').find((t) => t.issuer === 'sodax');
    if (!token)
      return c.json({ error: 'unsupported_asset', message: `${asset} not on SODAX/Hedera` }, 400);
    if (cfg.live && !budget.take(now()))
      return c.json({ error: 'daily_limit', message: '3 live calls per day per instance' }, 429);

    try {
      const r = await runHederaAction(
        { asset, notionalUsd, tokenId: token.address },
        cfg,
        makeDeps(cfg, vars),
      );
      if (key) done.set(key, r);
      return c.json(r, r.status === 'failed' ? 502 : 200);
    } catch (e) {
      return c.json({ error: 'action_failed', message: (e as Error).message }, 502);
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/admin/hedera', app: createHederaActionApp() };
