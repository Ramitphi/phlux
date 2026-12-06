// Free routes for the web app (no x402), rate-limited per IP. UI_ENABLED=false → 404.
//   POST /v1/ui/ask {text}       planner ask, notional capped at PREVIEW_MAX_NOTIONAL_USD, no HCS log
//   GET  /v1/ui/activity?limit&vault  newest-first HCS topic entries with HashScan links;
//                                      `vault` keeps only decisions tagged with that vault
//   GET  /v1/ui/policy           default policy limits + live-mode flags
// Middleware is attached per route, never `use('*')`: /v1/ui/portfolio belongs to another plugin.
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { ApiRoute } from '../../types.local';
import { loadEnv } from '../../env';
import {
  hashscanMessageUrl,
  hashscanTopicUrl,
  readTopic,
  type HederaNetwork,
  type ReadTopicOptions,
  type TopicEntry,
} from '../../hedera/hcs/mirror';
import { DEFAULT_POLICY, quotePipeline, type PipelineDeps } from '../../pipeline';
import { defaultDeps } from '../../pipeline/defaults';
import {
  explain,
  llmFromEnv,
  parseIntent,
  UnknownAssetError,
  type AskResult,
  type Llm,
} from '../../planner';
import { PREVIEW_MAX_NOTIONAL_USD, rateLimiter } from '../preview';
import { isLive } from '../../live';

type Env = Record<string, string | undefined>;

export const uiAskBody = z.object({ text: z.string().trim().min(1).max(500) });
const activityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Only decisions tagged with this vault (case-insensitive). */
  vault: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .optional(),
});

/** Keep only decision messages whose `vault` matches (case-insensitive). */
export function forVault(rows: TopicEntry[], vault: string): TopicEntry[] {
  const v = vault.toLowerCase();
  return rows.filter((e) => e.message.kind === 'decision' && e.message.vault?.toLowerCase() === v);
}

export interface UiOptions {
  env?: () => Env;
  /** Pipeline deps; the HCS logger is stripped unless UI_LOG_HCS=true (opt-in Hedera fees). */
  deps?: () => PipelineDeps;
  /** null = deterministic planner only. Omit to build from env. */
  llm?: Llm | null;
  readTopic?: (topicId: string, opts: ReadTopicOptions) => Promise<TopicEntry[]>;
  askLimit?: number;
  readLimit?: number;
  windowMs?: number;
}

const ipOf = (h: (name: string) => string | undefined) =>
  h('x-forwarded-for')?.split(',')[0]?.trim() || h('x-real-ip') || 'local';

/** Planner ask with the $100 cap checked after intent parsing and before any venue is quoted. */
async function cappedAsk(
  text: string,
  llmOpt: Llm | null | undefined,
  deps: () => PipelineDeps,
): Promise<AskResult | { tooLarge: true }> {
  const llm = llmOpt === undefined ? llmFromEnv() : llmOpt;
  const { intent, llmUsed } = await parseIntent(text, { llm });
  const model = (used: boolean) => ({ model: llm?.model ?? null, used });
  if (intent.action === 'status' || !intent.asset) {
    return {
      intent,
      result: null,
      explanation: 'Vault status is not available from the planner yet; ask for a quote instead.',
      llm: { ...model(llmUsed), intent: llmUsed, explain: false },
    };
  }
  if (intent.notionalUsd > PREVIEW_MAX_NOTIONAL_USD) return { tooLarge: true };
  const result = await quotePipeline(
    { asset: intent.asset, side: intent.side, notionalUsd: intent.notionalUsd },
    deps(),
  );
  const ex = await explain(result, { llm });
  return {
    intent,
    result,
    explanation: ex.text,
    llm: { ...model(llmUsed || ex.llmUsed), intent: llmUsed, explain: ex.llmUsed },
  };
}

export function createUiApp(opts: UiOptions = {}): Hono {
  const env = opts.env ?? (() => process.env);
  const deps = opts.deps ?? (() => defaultDeps());
  const read = opts.readTopic ?? readTopic;
  const windowMs = opts.windowMs ?? 60_000;
  const limiter =
    (allow: (ip: string) => boolean): MiddlewareHandler =>
    async (c, next) => {
      if (env().UI_ENABLED?.trim().toLowerCase() === 'false') {
        return c.json({ error: 'not_found' }, 404);
      }
      if (!allow(ipOf((n) => c.req.header(n)))) {
        return c.json({ error: 'rate_limited', retryAfterSec: Math.ceil(windowMs / 1000) }, 429);
      }
      await next();
    };
  const askGuard = limiter(rateLimiter(opts.askLimit ?? 10, windowMs));
  const readGuard = limiter(rateLimiter(opts.readLimit ?? 60, windowMs));
  const network = (): HederaNetwork => loadEnv(env()).HEDERA_NETWORK;

  const app = new Hono();

  app.post('/ask', askGuard, async (c) => {
    const parsed = uiAskBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', issues: z.flattenError(parsed.error) }, 400);
    }
    try {
      const logHcs = env().UI_LOG_HCS?.trim().toLowerCase() === 'true';
      const askDeps = () => (logHcs ? deps() : { ...deps(), hcs: undefined });
      const out = await cappedAsk(parsed.data.text, opts.llm, askDeps);
      if ('tooLarge' in out) {
        return c.json({ error: 'notional_too_large', maxUsd: PREVIEW_MAX_NOTIONAL_USD }, 400);
      }
      return c.json(out);
    } catch (err) {
      if (err instanceof UnknownAssetError) {
        return c.json(
          { error: 'unknown_asset', message: err.message, supported: err.supported },
          422,
        );
      }
      throw err;
    }
  });

  app.get('/activity', readGuard, async (c) => {
    const q = activityQuery.safeParse(c.req.query());
    if (!q.success) {
      return c.json({ error: 'invalid_query', issues: z.flattenError(q.error) }, 400);
    }
    const net = network();
    const topicId = env().HCS_TOPIC_ID?.trim() || null;
    if (!topicId) return c.json({ network: net, topicId: null, topicUrl: null, entries: [] });
    let rows: TopicEntry[];
    try {
      // Filtering happens after the read, so read a full mirror page when a vault is given.
      const limit = q.data.vault ? 100 : q.data.limit;
      rows = await read(topicId, { network: net, limit, order: 'desc' });
      if (q.data.vault) rows = forVault(rows, q.data.vault);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'mirror_unavailable', message }, 502);
    }
    const entries = rows
      .sort((a, b) => b.sequenceNumber - a.sequenceNumber)
      .slice(0, q.data.limit)
      .map((e) => ({
        sequenceNumber: e.sequenceNumber,
        consensusTimestamp: e.consensusTimestamp,
        hashscanUrl: hashscanMessageUrl(net, e.consensusTimestamp),
        message: e.message,
      }));
    return c.json({ network: net, topicId, topicUrl: hashscanTopicUrl(net, topicId), entries });
  });

  app.get('/policy', readGuard, (c) =>
    c.json({
      defaults: DEFAULT_POLICY,
      previewMaxUsd: PREVIEW_MAX_NOTIONAL_USD,
      live: {
        orders: isLive('ORDERS_LIVE', env() as Record<string, string | undefined>),
        ensRegister: isLive('ENS_REGISTER_LIVE', env() as Record<string, string | undefined>),
      },
      hederaNetwork: network(),
    }),
  );

  return app;
}

export const route: ApiRoute = { basePath: '/v1/ui', app: createUiApp() };
