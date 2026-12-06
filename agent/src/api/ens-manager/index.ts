// POST /admin/ens/manager (WP-54): write the fund-manager agent's records on the parent ENS name.
// ADMIN_TOKEN-gated. Dry run by default; broadcasts only with body {"live":true} AND
// ENS_REGISTER_LIVE != "false". See README.md.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { ApiRoute } from '../../types.local';
import { tokenMatches } from '../admin';
import { baseUrlFor } from '../agents';
import { EnsError, ensParent, publicWebUrl, type EnsDeps } from '../../ens';
import {
  buildManagerRecords,
  writeManagerRecords,
  type ManagerWriteResult,
} from '../../ens/manager';
import type { AgentRecords } from '../../ens';

type Vars = Record<string, string | undefined>;
const body = z.object({ live: z.boolean().default(false) });

const STATUS: Record<EnsError['code'], 403 | 409 | 503> = {
  name_taken: 409,
  live_disabled: 403,
  no_signer: 503,
  signer_not_authorized: 503,
};

/** AGENT_PRIVATE_KEY's address, else PHLUX_AGENT_ADDRESS / AGENT_ADDRESS. */
export function managerAddress(env: Vars): Address | null {
  const pk = env.AGENT_PRIVATE_KEY?.trim();
  if (pk) {
    try {
      return privateKeyToAccount(pk as Hex).address;
    } catch {
      /* fall through */
    }
  }
  const a = (env.PHLUX_AGENT_ADDRESS ?? env.AGENT_ADDRESS)?.trim();
  return a && /^0x[0-9a-fA-F]{40}$/.test(a) ? (a as Address) : null;
}

export interface EnsManagerOptions {
  env?: () => Vars;
  deps?: EnsDeps;
  write?: (records: AgentRecords, live: boolean, env: Vars) => Promise<ManagerWriteResult>;
}

export function createEnsManagerApp(opts: EnsManagerOptions = {}): Hono {
  const rawEnv = opts.env ?? (() => process.env);
  const write =
    opts.write ??
    ((records, live, env) => writeManagerRecords(records, { ...opts.deps, env, live }));
  const app = new Hono();

  const authFail = (c: Context, vars: Vars) => {
    const expected = vars.ADMIN_TOKEN?.trim();
    if (!expected) return c.json({ error: 'admin_token_required' }, 403);
    const m = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '');
    if (!m || !tokenMatches(m[1]!.trim(), expected)) return c.json({ error: 'unauthorized' }, 401);
    return null;
  };

  app.post('/manager', async (c) => {
    const vars = rawEnv();
    const denied = authFail(c, vars);
    if (denied) return denied;
    let json: unknown = {};
    try {
      const raw = await c.req.text();
      if (raw.trim()) json = JSON.parse(raw);
    } catch {
      return c.json({ error: 'invalid_body', message: 'expected JSON' }, 400);
    }
    const parsed = body.safeParse(json);
    if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    const agent = managerAddress(vars);
    if (!agent)
      return c.json({ error: 'no_agent', need: ['AGENT_PRIVATE_KEY or PHLUX_AGENT_ADDRESS'] }, 503);
    const records = buildManagerRecords({
      parent: ensParent(vars),
      agent,
      baseUrl: baseUrlFor(c, vars),
      webUrl: publicWebUrl(vars),
      hederaAccountId: vars.HEDERA_ACCOUNT_ID?.trim() || undefined,
      hcsTopicId: vars.HCS_TOPIC_ID?.trim() || undefined,
    });
    try {
      const tx = await write(records, parsed.data.live, vars);
      return c.json({ ...tx, records });
    } catch (e) {
      if (e instanceof EnsError)
        return c.json({ error: e.code, message: e.message }, STATUS[e.code]);
      return c.json({ error: 'ens_unavailable', message: String(e) }, 502);
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/admin/ens', app: createEnsManagerApp() };
