// POST /admin/scheduler/run {dryRun?, vault?} (WP-56): ADMIN_TOKEN-gated fund-manager run.
// Called every 15 min by .github/workflows/scheduler.yml. Live unless REBALANCE_LIVE=false or dryRun.
import { Hono } from 'hono';
import { z } from 'zod';
import { getAddress } from 'viem';
import type { ApiRoute } from '../../types.local';
import { tokenMatches } from '../admin';
import { runScheduler, schedulerConfig, type SchedulerDeps } from '../../scheduler';
import { liveSchedulerDeps } from '../../scheduler/live';
import {
  ensureHederaPosition,
  mirrorBalance,
  mirrorLogged,
  mirrorPositionTxs,
  type HederaPositionDeps,
} from '../../scheduler/hedera-position';
import { liveActionDeps } from '../../orders/hedera-action-live';

const liveHederaDeps: HederaPositionDeps = {
  balance: mirrorBalance,
  logged: mirrorLogged,
  positionTxs: mirrorPositionTxs,
  action: liveActionDeps,
  now: () => new Date(),
};

type Vars = Record<string, string | undefined>;

const body = z.object({
  dryRun: z.boolean().optional(),
  vault: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .optional(),
});

export interface SchedulerRouteOptions {
  env?: () => Vars;
  deps?: (env: Vars) => SchedulerDeps;
  hedera?: HederaPositionDeps;
}

export function createSchedulerApp(opts: SchedulerRouteOptions = {}): Hono {
  const env = opts.env ?? (() => process.env);
  const makeDeps = opts.deps ?? liveSchedulerDeps;
  let running = false;
  const app = new Hono();

  app.post('/run', async (c) => {
    const vars = env();
    const expected = vars.ADMIN_TOKEN?.trim();
    if (!expected) return c.json({ error: 'admin_token_required' }, 403);
    const m = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '');
    if (!m || !tokenMatches(m[1]!.trim(), expected)) return c.json({ error: 'unauthorized' }, 401);
    const raw = await c.req.text();
    let json: unknown = {};
    try {
      if (raw.trim()) json = JSON.parse(raw);
    } catch {
      json = null;
    }
    const parsed = body.safeParse(json);
    if (!parsed.success)
      return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
    if (running) return c.json({ error: 'already_running' }, 409);
    running = true;
    try {
      const cfg = schedulerConfig(vars, parsed.data.dryRun === true);
      const vault = parsed.data.vault ? getAddress(parsed.data.vault) : undefined;
      const summary = await runScheduler(cfg, makeDeps(vars), vault);
      // The fund manager's own Hedera position (once): skipped on dry runs and single-vault runs.
      const hedera =
        cfg.live && !vault
          ? await ensureHederaPosition(vars, opts.hedera ?? liveHederaDeps).catch((e: Error) => ({
              status: 'failed' as const,
              error: e.message,
            }))
          : { status: 'skipped' as const, reason: cfg.live ? 'single-vault run' : 'dry run' };
      return c.json({ ...summary, hedera });
    } catch (e) {
      return c.json({ error: 'scheduler_failed', message: (e as Error).message }, 500);
    } finally {
      running = false;
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/admin/scheduler', app: createSchedulerApp() };
