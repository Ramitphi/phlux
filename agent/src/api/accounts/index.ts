// Accounts API (WP-36). Same account model for both front doors:
//   POST /v1/accounts                  x402-paid (ACCOUNT_OPEN_PRICE_USD, default 0.10) OR body.auth (OwnerAuth)
//   GET  /v1/accounts/:owner           free: vault address, deployed chains, ENS
//   POST /v1/accounts/:owner/intents   x402-paid at the quote price OR body.auth; owner must match
//   GET  /v1/accounts/:owner/deposit   free: vault + cash token per chain
// A request with `auth` and no payment header uses the signature; anything else goes to the paywall.
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getAddress, isAddress, type Address } from 'viem';
import { z } from 'zod';
import { getChain } from '@phlux/config';
import type { ApiRoute } from '../../types.local';
import { paid, quotePriceUsd, type PaidConfig } from '../../payments';
import type { PipelineDeps } from '../../pipeline';
import { defaultDeps } from '../../pipeline/defaults';
import type { Llm } from '../../planner';
import { tradeExecutor } from './execute';
import { baseUrlFor } from '../agents';
import { RegistrationLimiter, maxPerDay } from '../../ens/limits';
import {
  AuthError,
  IntentError,
  NonceStore,
  VAULT_CHAINS,
  accountFor,
  mirrorEvmAlias,
  openAccount,
  resolveOwner,
  rpcVaultClient,
  tradeIntent,
  vaultConfig,
  type AccountAction,
  type AccountDeps,
  type EvmAliasLookup,
  type ExecuteFn,
  type OwnerAuth,
} from '../../accounts';

const hex = (n: number) => new RegExp(`^0x[0-9a-fA-F]{${n}}$`);
const ownerAuth = z.object({
  owner: z.string().regex(hex(40)),
  message: z.string().max(512),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
}) as unknown as z.ZodType<OwnerAuth>;

export const openBody = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,32}$/)
    .optional(),
  chains: z.array(z.enum(VAULT_CHAINS)).min(1).optional(),
  auth: ownerAuth.optional(),
});
const ticker = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9.]{0,9}$/);
export const intentBody = z.union([
  z.object({
    text: z.string().min(1).max(500),
    dryRun: z.boolean().optional(),
    auth: ownerAuth.optional(),
  }),
  z.object({
    asset: ticker,
    side: z.enum(['buy', 'sell']),
    notionalUsd: z.number().positive().max(1_000_000),
    dryRun: z.boolean().optional(),
    auth: ownerAuth.optional(),
  }),
]);

export const openPriceUsd = (env: Record<string, string | undefined> = process.env) => {
  const n = Number(env.ACCOUNT_OPEN_PRICE_USD);
  return env.ACCOUNT_OPEN_PRICE_USD && Number.isFinite(n) && n > 0 ? n : 0.1;
};

export interface AccountsRouteOptions {
  deps?: () => AccountDeps;
  pipeline?: () => PipelineDeps;
  execute?: ExecuteFn;
  /** null = deterministic intent parsing only; omit to use OPENAI_API_KEY when set. */
  llm?: Llm | null;
  evmAlias?: EvmAliasLookup;
  nonces?: NonceStore;
  payment?: Partial<PaidConfig>;
  now?: () => number;
  /** Override for the payer's CAIP-2 network; default: read from the x402 payment header. */
  payerNetwork?: (c: Context) => string | undefined;
}

type Env = { Variables: { payer: string; priceUsd: number; body: unknown; owner: Address } };

const paymentHeaderOf = (c: Context) =>
  c.req.header('payment-signature') ?? c.req.header('x-payment');
const hasPayment = (c: Context) => !!paymentHeaderOf(c);

/** `c.get('payerNetwork')` from paid() (WP-37, #47) when present, else the payment header. */
const networkOf = (c: Context): string | undefined =>
  (c.get('payerNetwork' as never) as string | undefined) ?? paymentNetwork(c);

/** CAIP-2 network of the x402 payment (v2 `accepted.network`, v1 top-level `network`). */
export function paymentNetwork(c: Context): string | undefined {
  const h = paymentHeaderOf(c);
  if (!h) return undefined;
  try {
    const p = JSON.parse(Buffer.from(h, 'base64').toString()) as {
      accepted?: { network?: unknown };
      network?: unknown;
    };
    const n = p.accepted?.network ?? p.network;
    return typeof n === 'string' ? n : undefined;
  } catch {
    return undefined;
  }
}

export function createAccountsApp(opts: AccountsRouteOptions = {}) {
  const handles = new Map<string, string>();
  let cached: AccountDeps | undefined;
  const deps = () =>
    (cached ??= opts.deps?.() ?? {
      vault: vaultConfig(),
      chain: rpcVaultClient(),
      handles,
      baseUrl: process.env.PUBLIC_BASE_URL,
      ensLimiter: new RegistrationLimiter(maxPerDay(process.env)),
    });
  const pipeline = opts.pipeline ?? (() => defaultDeps());
  const nonces = opts.nonces ?? new NonceStore();
  let alias: EvmAliasLookup | undefined;
  const evmAlias = () => (alias ??= opts.evmAlias ?? mirrorEvmAlias());
  let executor: ExecuteFn | undefined;
  const app = new Hono<Env>();

  /** Validate the body (before any charge), then OwnerAuth or the paywall. */
  const gate = (
    schema: z.ZodType,
    action: AccountAction,
    priceUsd: () => number,
  ): MiddlewareHandler<Env> => {
    const paywall = paid({ priceUsd, description: `Phlux account: ${action}`, ...opts.payment });
    return async (c, next) => {
      const parsed = schema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
      c.set('body', parsed.data);
      const auth = (parsed.data as { auth?: OwnerAuth }).auth;
      const resolve = async (payer?: string) => {
        try {
          const a = payer
            ? ({
                kind: 'x402',
                payer,
                network: (opts.payerNetwork ?? networkOf)(c),
                owner: auth,
              } as const)
            : ({ kind: 'owner', auth: auth! } as const);
          c.set(
            'owner',
            await resolveOwner(a, action, { nonces, evmAlias: evmAlias(), now: opts.now?.() }),
          );
        } catch (e) {
          if (e instanceof AuthError)
            return c.json({ error: e.code, message: e.message }, e.status);
          throw e;
        }
        const want = c.req.param('owner');
        if (want && want.toLowerCase() !== c.get('owner').toLowerCase())
          return c.json(
            { error: 'not_owner', message: `authenticated as ${c.get('owner')}, not ${want}` },
            403,
          );
        await next();
      };
      if (auth && !hasPayment(c)) return resolve();
      // Inside the paywall, a refusal must land in c.res (non-2xx → x402 does not settle).
      return paywall(c as never, async () => {
        const refused = await resolve(c.get('payer'));
        if (refused) c.res = refused;
      });
    };
  };

  const ownerParam = (c: Context) => {
    const o = c.req.param('owner') ?? '';
    return isAddress(o) ? getAddress(o) : null;
  };

  app.post(
    '/',
    gate(openBody, 'open', () => openPriceUsd()),
    async (c) => {
      const body = c.get('body') as z.infer<typeof openBody>;
      return c.json(
        await openAccount(
          c.get('owner'),
          // ENS records use https on Vercel when PUBLIC_BASE_URL is unset.
          { handle: body.handle, chains: body.chains, baseUrl: baseUrlFor(c, process.env) },
          deps(),
        ),
      );
    },
  );

  app.get('/:owner', async (c) => {
    const owner = ownerParam(c);
    if (!owner) return c.json({ error: 'invalid_owner', message: 'expected 0x address' }, 400);
    return c.json(await accountFor(owner, deps(), { handle: c.req.query('handle') }));
  });

  app.post(
    '/:owner/intents',
    gate(intentBody, 'intent', () => quotePriceUsd()),
    async (c) => {
      const input = c.get('body') as z.infer<typeof intentBody>; // extra `auth` is ignored
      try {
        const d = { ...deps(), pipeline: pipeline(), llm: opts.llm };
        // Default executor: WP-17 executeTrade (dry run unless dryRun:false AND its live gates pass).
        const execute = (executor ??= opts.execute ?? tradeExecutor());
        return c.json(
          await tradeIntent(c.get('owner'), input, execute, d, { dryRun: input.dryRun }),
        );
      } catch (e) {
        if (e instanceof IntentError) return c.json({ error: e.code, message: e.message }, 400);
        throw e;
      }
    },
  );

  app.get('/:owner/deposit', async (c) => {
    const owner = ownerParam(c);
    if (!owner) return c.json({ error: 'invalid_owner', message: 'expected 0x address' }, 400);
    const acct = await accountFor(owner, deps());
    return c.json({
      owner,
      vault: acct.vault,
      chains: VAULT_CHAINS.map((k) => {
        const ch = getChain(k);
        return {
          chain: k,
          chainId: ch.chainId,
          vault: acct.vault,
          deployed: acct.deployed[k],
          cash: ch.cash ?? null,
        };
      }),
      notes: [
        'Send the chain’s cash token to the vault address; the same address works on every chain.',
        'If the vault is not deployed yet on a chain, open the account first (POST /v1/accounts).',
        'Any other chain/token: bridge via LI.FI (follow-up, not wired yet).',
      ],
    });
  });

  return app;
}

export const route: ApiRoute = {
  basePath: '/v1/accounts',
  app: createAccountsApp() as unknown as Hono,
};
