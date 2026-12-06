// One-click buy (WP-43):
//   POST /v1/buy         {asset, side:'buy', notionalUsd, chain?, fundingChain?, handle?, authorization?, permit?, auth?, dryRun?}
//                        fundingChain ≠ chain: pay on fundingChain, the agent bridges (LI.FI) and buys on chain (WP-63)
//                        → vault (admin key) → ENS (agent key) → fund (EIP-3009 transfer to the vault,
//                          or permit + transferFrom) → trade
//   GET  /v1/buy/status  keys/gates/balances, no secrets
// Live gates: VAULTS_LIVE, ENS_REGISTER_LIVE, EXECUTE_LIVE: ON by default, "false" turns one off (src/live.ts).
import { Hono, type Context, type MiddlewareHandler, type Next } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import {
  NonceStore,
  predictVault,
  rpcVaultClient,
  vaultConfig,
  type OwnerAuth,
} from '../../accounts';
import { executeTrade } from '../../executor';
import { RegistrationLimiter, maxPerDay } from '../../ens/limits';
import { defaultDeps } from '../../pipeline/defaults';
import {
  BUY_CHAINS,
  FUNDING_CHAINS,
  BuyError,
  authenticate,
  oneClickBuy,
  type BuyDeps,
  type BuyRequest,
  type Permit,
} from '../../buy';
import { rpcBuyChain, type BuyChain } from '../../buy/chain';
import { normalizedEnv } from '../../buy/keys';
import { buyStatus } from '../../buy/status';
import { tradeExecutor } from '../accounts/execute';
import { baseUrlFor } from '../agents';
// scheduler/live is imported lazily: it pulls in ../registry, and a static import here closes an
// import cycle (registry.generated → api/agent-buy → api/buy → scheduler/live → registry) that
// leaves modules uninitialized at startup.
const schedulerLive = () => import('../../scheduler/live');
import { paid, type PaidConfig } from '../../payments/middleware';

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const uint = z
  .union([z.string().regex(/^\d{1,78}$/), z.number().int().nonnegative()])
  .transform(String);
const sig65 = z.string().regex(/^0x[0-9a-fA-F]{130}$/, '65-byte hex signature');
const splitSig = { v: z.number().int().optional(), r: hex32.optional(), s: hex32.optional() };
const hasSig = (p: { signature?: string; v?: number; r?: string; s?: string }) =>
  !!p.signature || (p.v !== undefined && !!p.r && !!p.s);

export const buyBody = z.object({
  asset: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9.]{0,9}$/),
  side: z.literal('buy').default('buy'),
  notionalUsd: z.number().positive().max(1_000_000),
  chain: z.enum(BUY_CHAINS).default('base'),
  fundingChain: z.enum(FUNDING_CHAINS).optional(),
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,32}$/)
    .optional(),
  permit: z
    .object({
      token: addr,
      owner: addr,
      spender: addr,
      value: uint,
      nonce: uint,
      deadline: uint,
      signature: sig65,
      ...splitSig,
    })
    .partial({ token: true, nonce: true, signature: true })
    .refine(hasSig, { message: 'permit needs signature or v, r, s' })
    .optional(),
  // EIP-3009 TransferWithAuthorization on `chain`'s cash token (domains: buy/domains.ts), to = the vault.
  authorization: z
    .object({
      chainId: z.number().int().positive().optional(),
      token: addr,
      from: addr,
      to: addr,
      value: uint,
      validAfter: uint,
      validBefore: uint,
      nonce: hex32,
      signature: sig65.optional(),
      ...splitSig,
    })
    .refine(hasSig, { message: 'authorization needs signature or v, r, s' })
    .optional(),
  auth: z
    .object({
      owner: addr,
      message: z.string().max(512),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
    })
    .optional(),
  dryRun: z.boolean().optional(),
});

export interface BuyRouteOptions {
  /** Build the deps per request (tests inject mocks). */
  deps?: (base: { env: Record<string, string | undefined>; baseUrl: string }) => BuyDeps;
  rpc?: BuyChain;
  env?: Record<string, string | undefined>;
  /** x402 paywall before the buy (the agentic route /v1/agent/buy). Omit = free (web app). */
  payment?: Partial<PaidConfig>;
}

/** x402 service fee for an agent-initiated buy (USD). The order itself is funded by the EIP-3009 transfer. */
export const agentBuyPriceUsd = (e: Record<string, string | undefined> = process.env) => {
  const n = Number(e.X402_BUY_PRICE_USD);
  return Number.isFinite(n) && n > 0 ? n : 0.05;
};

export function createBuyApp(opts: BuyRouteOptions = {}): Hono {
  const nonces = new NonceStore();
  const env = () => normalizedEnv(opts.env ?? process.env);
  let limiter: RegistrationLimiter | undefined;
  let vaultLimiter: RegistrationLimiter | undefined;
  const rpc = () => opts.rpc ?? rpcBuyChain(env());
  const defaults = ({
    env: e,
    baseUrl,
  }: {
    env: Record<string, string | undefined>;
    baseUrl: string;
  }): BuyDeps => {
    const vault = vaultConfig(e);
    return {
      env: e,
      rpc: rpc(),
      vault,
      vaultOf: (o) => predictVault(o, vault, rpcVaultClient(e)),
      ens: { env: e },
      ensLimiter: (limiter ??= new RegistrationLimiter(maxPerDay(e))),
      vaultLimiter: (vaultLimiter ??= new RegistrationLimiter(
        maxPerDay(e, 'VAULTS_MAX_PER_DAY', 20),
      )),
      nonces,
      pipeline: defaultDeps(),
      execute: tradeExecutor((req) => executeTrade(req, { env: e })),
      baseUrl,
      bridge: async (p) => (await schedulerLive()).bridgeCash(p, e),
      publishPending: async (rec) => {
        await (await schedulerLive()).liveSchedulerDeps(e).publish(rec);
      },
    };
  };
  const app = new Hono();

  app.get('/status', async (c) => {
    const e = env();
    return c.json(await buyStatus(e, rpc(), vaultConfig(e).factory));
  });

  // Validate before charging: a malformed request never reaches the paywall.
  const validate = async (c: Context, next: Next) => {
    const parsed = buyBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    await next();
  };
  // Built on the first request, not at module load: /v1/agent/buy creates this app while the plugin
  // registry is still loading, and the payments module may not be initialized yet (import cycle).
  let pw: MiddlewareHandler | undefined;
  const paywall: MiddlewareHandler = async (c, next) => {
    if (!opts.payment) return next();
    pw ??= paid({
      priceUsd: () => agentBuyPriceUsd(env()),
      description: 'Phlux fund manager: buy a tokenized stock into your vault (one-click buy)',
      ...opts.payment,
    }) as unknown as MiddlewareHandler;
    return pw(c, next);
  };

  app.post('/', validate, paywall, async (c) => {
    const parsed = buyBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    const req = parsed.data as BuyRequest & { permit?: Permit; auth?: OwnerAuth };
    const e = env();
    const deps = (opts.deps ?? defaults)({ env: e, baseUrl: baseUrlFor(c, e) });
    try {
      const owner = await authenticate(req, deps);
      return c.json(await oneClickBuy(owner, req, deps));
    } catch (err) {
      if (err instanceof BuyError)
        return c.json({ error: err.code, message: err.message }, err.status);
      throw err;
    }
  });
  return app;
}

export const route: ApiRoute = { basePath: '/v1/buy', app: createBuyApp() };
