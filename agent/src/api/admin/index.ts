// POST /admin/hcs/topic + GET /admin/hcs/status (WP-29c). Operator-only bootstrap for the HCS
// decisions topic, guarded by `authorization: Bearer <ADMIN_TOKEN>`. See README.md.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { ApiRoute } from '../../types.local';
import { loadEnv } from '../../env';
import { MIRROR_URLS, hashscanTopicUrl, type HederaNetwork } from '../../hedera/hcs/mirror';
import {
  DECISIONS_TOPIC_MEMO,
  helloMessage,
  sdkTopicAdmin,
  type TopicAdmin,
} from '../../hedera/hcs/topic';

type Vars = Record<string, string | undefined>;

export interface AdminOptions {
  /** Raw env (tests inject). Read per request so Vercel env changes need no code reload. */
  env?: () => Vars;
  topicAdmin?: (network: HederaNetwork, accountId: string, keyHex: string) => TopicAdmin;
  fetch?: typeof fetch;
  now?: () => Date;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
/** Constant-time compare (hashing first equalises lengths). */
export function tokenMatches(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

export function createAdminApp(opts: AdminOptions = {}): Hono {
  const rawEnv = opts.env ?? (() => process.env);
  const makeAdmin = opts.topicAdmin ?? sdkTopicAdmin;
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());
  const app = new Hono();

  const authFail = (c: Context, vars: Vars) => {
    const expected = vars.ADMIN_TOKEN?.trim();
    if (!expected) return c.json({ error: 'admin_token_required' }, 403);
    const m = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '');
    if (!m || !tokenMatches(m[1]!.trim(), expected)) return c.json({ error: 'unauthorized' }, 401);
    return null;
  };

  app.post('/hcs/topic', async (c) => {
    const vars = rawEnv();
    const denied = authFail(c, vars);
    if (denied) return denied;
    const env = loadEnv(vars);
    const existing = vars.HCS_TOPIC_ID?.trim();
    if (existing && c.req.query('force') !== 'true') {
      return c.json(
        { error: 'topic_exists', topicId: existing, hint: 'add ?force=true to create another' },
        409,
      );
    }
    if (!env.HEDERA_ACCOUNT_ID || !env.HEDERA_PRIVATE_KEY) {
      return c.json(
        { error: 'hedera_credentials_missing', need: ['HEDERA_ACCOUNT_ID', 'HEDERA_PRIVATE_KEY'] },
        503,
      );
    }
    const network = env.HEDERA_NETWORK;
    try {
      const admin = makeAdmin(network, env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY);
      const topicId = await admin.createTopic(DECISIONS_TOPIC_MEMO, {
        adminKey: c.req.query('adminKey') === 'true',
      });
      const agent = vars.AGENT_ENS_NAME?.trim() || 'phlux.eth';
      const hello = helloMessage(agent, now());
      let helloSeq: number | null = null;
      try {
        helloSeq = (await admin.submitRaw(topicId, new TextEncoder().encode(JSON.stringify(hello))))
          .sequenceNumber;
      } catch {
        // Topic exists already; a failed hello must not hide its id.
      }
      return c.json({
        topicId,
        network,
        hashscanUrl: hashscanTopicUrl(network, topicId),
        hello: { ...hello, sequenceNumber: helloSeq, published: helloSeq !== null },
        next: `set HCS_TOPIC_ID=${topicId} in Vercel and redeploy`,
      });
    } catch (e) {
      return c.json({ error: 'topic_create_failed', network, message: (e as Error).message }, 502);
    }
  });

  app.get('/hcs/status', async (c) => {
    const vars = rawEnv();
    const denied = authFail(c, vars);
    if (denied) return denied;
    const env = loadEnv(vars);
    const network = env.HEDERA_NETWORK;
    const topicId = vars.HCS_TOPIC_ID?.trim() || null;
    const accountId = env.HEDERA_ACCOUNT_ID ?? null;
    let balance: { tinybars: number; hbar: number } | null = null;
    let balanceError: string | undefined;
    if (accountId) {
      try {
        const res = await doFetch(`${MIRROR_URLS[network]}/api/v1/accounts/${accountId}`, {
          headers: { accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`mirror ${res.status}`);
        const body = (await res.json()) as { balance?: { balance?: number } };
        const tinybars = body.balance?.balance;
        if (typeof tinybars !== 'number') throw new Error('mirror response has no balance');
        balance = { tinybars, hbar: tinybars / 1e8 };
      } catch (e) {
        balanceError = (e as Error).message;
      }
    }
    return c.json({
      network,
      operator: { accountId, hasKey: Boolean(env.HEDERA_PRIVATE_KEY), balance, balanceError },
      topicId,
      topicUrl: topicId ? hashscanTopicUrl(network, topicId) : null,
    });
  });
  return app;
}

export const route: ApiRoute = { basePath: '/admin', app: createAdminApp() };
