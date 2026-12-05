// Agent names on ENS (free routes):
//   GET  /v1/agents/:name   alice | alice.phluxtrade.eth -> addresses + text records, read via ENS
//   POST /v1/agents         {handle, owner, dryRun?, auth?, ...profile} -> predicted name, records, tx
// Live registration (dryRun:false) needs EITHER `authorization: Bearer <ADMIN_TOKEN>` (operators, no
// limits) OR `auth`: an OwnerAuth signed by `owner` for action `register` (website users; rate
// limited, see limits.ts). See ens/SETUP.md.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Address } from 'viem';
import {
  AuthError,
  NonceStore,
  predictVault,
  rpcVaultClient,
  vaultConfig,
  verifyOwnerAuth,
} from '../../accounts';
import { RegistrationLimiter, maxPerDay } from './limits';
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
  /** OwnerAuth for action `register`, signed by `owner`: lets a browser register live. */
  auth: z
    .object({
      owner: address,
      message: z.string().max(1000),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/) as unknown as z.ZodType<`0x${string}`>,
    })
    .optional(),
});

export interface AgentsDeps extends EnsDeps {
  resolve?: (name: string) => Promise<ResolvedAgent>;
  register?: (input: RegisterInput) => Promise<RegisterResult>;
  /** Owner -> PhluxVault (same address on every vault chain). Default: accounts `predictVault`. */
  vaultOf?: (owner: Address) => Promise<Address | null>;
  nonces?: NonceStore;
  limiter?: RegistrationLimiter;
  now?: () => number;
}

/** Records default to the owner's vault on Base/Robinhood/Arbitrum; Ethereum stays the owner. */
async function defaultAddresses(
  owner: Address,
  vaultOf: (o: Address) => Promise<Address | null>,
): Promise<Partial<Record<EvmChainKey, Address>>> {
  const vault = await vaultOf(owner).catch(() => null);
  const out: Partial<Record<EvmChainKey, Address>> = { ethereum: owner };
  if (vault) for (const c of EVM_CHAINS) if (c !== 'ethereum') out[c] = vault;
  return out;
}

/** PUBLIC_BASE_URL, else the proxy's scheme + host (Vercel terminates TLS, so the URL says http). */
export function baseUrlFor(c: Context, env: Record<string, string | undefined>): string {
  if (env.PUBLIC_BASE_URL) return env.PUBLIC_BASE_URL;
  const url = new URL(c.req.url);
  const first = (h?: string) => h?.split(',')[0]?.trim() || undefined;
  const proto = first(c.req.header('x-forwarded-proto')) ?? url.protocol.replace(/:$/, '');
  const host = first(c.req.header('x-forwarded-host')) ?? c.req.header('host') ?? url.host;
  return `${proto}://${host}`;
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
  const vaultOf =
    deps.vaultOf ?? ((o: Address) => predictVault(o, vaultConfig(env), rpcVaultClient(env)));
  const nonces = deps.nonces ?? new NonceStore();
  const limiter = deps.limiter ?? new RegistrationLimiter(maxPerDay(env));
  const now = deps.now ?? Date.now;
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
    const { handle, owner, dryRun, auth, addresses, ...profile } = parsed.data;
    let limited: string | null = null; // owner whose rate-limit slot this request holds
    if (!dryRun) {
      // Live registration spends the registrar key's ETH: admin bearer, or a rate-limited owner signature.
      const bearer =
        /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1]?.trim() ?? '';
      const admin = !!env.ADMIN_TOKEN && tokenMatches(bearer, env.ADMIN_TOKEN);
      if (!admin && !auth) {
        if (!env.ADMIN_TOKEN)
          return c.json(
            {
              error: 'admin_token_required',
              message: 'live registration needs an owner signature (auth) or ADMIN_TOKEN',
            },
            403,
          );
        return c.json(
          {
            error: 'unauthorized',
            message:
              'send auth (OwnerAuth, action register) or authorization: Bearer <ADMIN_TOKEN>',
          },
          401,
        );
      }
      if (!admin && auth) {
        if (auth.owner.toLowerCase() !== owner.toLowerCase())
          return c.json({ error: 'owner_mismatch', message: 'auth.owner must equal owner' }, 401);
        if (env.ENS_REGISTER_LIVE !== 'true')
          return c.json(
            {
              error: 'live_off',
              message: 'live ENS registration is switched off (ENS_REGISTER_LIVE)',
            },
            403,
          );
        try {
          await verifyOwnerAuth(auth, 'register', { nonces, now: now() });
        } catch (e) {
          if (e instanceof AuthError)
            return c.json({ error: e.code, message: e.message }, e.status);
          throw e;
        }
        const hit = limiter.reserve(owner, now());
        if (hit)
          return c.json(
            {
              error: 'rate_limited',
              message:
                hit === 'owner'
                  ? 'one live registration per owner per day'
                  : 'daily registration budget used up; try tomorrow',
            },
            429,
          );
        limited = owner;
      }
    }
    const baseUrl = baseUrlFor(c, env);
    const resolvedAddresses = addresses ?? (await defaultAddresses(owner, vaultOf));
    const records = buildRecords(
      { handle, owner, baseUrl, addresses: resolvedAddresses, ...profile },
      parent,
    );
    try {
      const tx = await register({ handle, owner, records, dryRun });
      if (!tx.live || !tx.txHash) return c.json({ ...tx, records });
      return c.json({
        status: 'sent' as const,
        txHash: tx.txHash,
        txUrl: `https://etherscan.io/tx/${tx.txHash}`,
        name: tx.name,
        ensUrl: `https://app.ens.domains/${tx.name}`,
        records,
      });
    } catch (e) {
      if (limited) limiter.release(limited, now());
      if (e instanceof EnsError)
        return c.json({ error: e.code, message: e.message }, STATUS[e.code]);
      return c.json({ error: 'ens_unavailable', message: String(e) }, 502);
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/agents', app: createAgentsApp() };
