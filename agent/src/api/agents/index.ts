// Agent names on ENS (free routes):
//   GET  /v1/agents/:name   alice | alice.phluxtrade.eth -> addresses + text records, read via ENS
//   POST /v1/agents         {handle, owner, dryRun?, ...profile} -> predicted name, records, tx
// Live registration (dryRun:false) needs `authorization: Bearer <ADMIN_TOKEN>`; see ens/SETUP.md.
// TODO(payments): live registration should be x402-paid and owner-signed before going public.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import {
  EVM_CHAINS,
  EnsError,
  buildRecords,
  ensParent,
  registerAgent,
  resolveAgent,
  type EnsDeps,
  type EvmChainKey,
  type RegisterInput,
  type RegisterResult,
  type ResolvedAgent,
} from '../../ens';

const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'expected 0x address') as unknown as z.ZodType<`0x${string}`>;

export const registerBody = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,32}$/, '3-32 chars of a-z, 0-9, -'),
  owner: address,
  dryRun: z.boolean().default(true),
  addresses: z
    .object(
      Object.fromEntries(EVM_CHAINS.map((c) => [c, address])) as Record<
        EvmChainKey,
        typeof address
      >,
    )
    .partial()
    .optional(),
  hederaAccountId: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  hcsTopicId: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  capabilities: z
    .array(z.string().regex(/^[a-z0-9-]{1,32}$/))
    .max(16)
    .optional(),
  assets: z
    .array(z.string().regex(/^[A-Z][A-Z0-9.]{0,9}$/))
    .max(32)
    .optional(),
});

export interface AgentsDeps extends EnsDeps {
  resolve?: (name: string) => Promise<ResolvedAgent>;
  register?: (input: RegisterInput) => Promise<RegisterResult>;
}

const STATUS: Record<EnsError['code'], 403 | 409 | 503> = {
  name_taken: 409,
  live_disabled: 403,
  no_signer: 503,
  signer_not_authorized: 503,
};

/** Constant-time compare: hashing first gives equal-length buffers whatever the input lengths. */
export function tokenMatches(given: string, expected: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return given.length > 0 && timingSafeEqual(h(given), h(expected));
}

export function createAgentsApp(deps: AgentsDeps = {}): Hono {
  const env = deps.env ?? process.env;
  const parent = ensParent(env);
  const resolve = deps.resolve ?? ((n: string) => resolveAgent(n, deps.client, parent));
  const register = deps.register ?? ((i: RegisterInput) => registerAgent(i, deps));
  const app = new Hono();

  app.get('/:name', async (c) => {
    let agent: ResolvedAgent;
    try {
      agent = await resolve(c.req.param('name'));
    } catch (e) {
      const bad = e instanceof Error && /invalid|normaliz|illegal/i.test(e.message);
      return c.json(
        { error: bad ? 'invalid_name' : 'ens_unavailable', message: String(e) },
        bad ? 400 : 502,
      );
    }
    return agent.found ? c.json(agent) : c.json({ error: 'not_found', name: agent.name }, 404);
  });

  app.post('/', async (c) => {
    const parsed = registerBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    const { handle, owner, dryRun, ...profile } = parsed.data;
    if (!dryRun) {
      // Live registration spends the registrar key's ETH: admin only. Dry runs stay open.
      if (!env.ADMIN_TOKEN)
        return c.json(
          { error: 'admin_token_required', message: 'live registration needs ADMIN_TOKEN set' },
          403,
        );
      const bearer = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
      if (!tokenMatches(bearer.trim(), env.ADMIN_TOKEN))
        return c.json(
          { error: 'unauthorized', message: 'authorization: Bearer <ADMIN_TOKEN>' },
          401,
        );
    }
    const baseUrl = env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin;
    const records = buildRecords({ handle, owner, baseUrl, ...profile }, parent);
    try {
      const tx = await register({ handle, owner, records, dryRun });
      return c.json({ ...tx, records });
    } catch (e) {
      if (e instanceof EnsError)
        return c.json({ error: e.code, message: e.message }, STATUS[e.code]);
      return c.json({ error: 'ens_unavailable', message: String(e) }, 502);
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/agents', app: createAgentsApp() };
