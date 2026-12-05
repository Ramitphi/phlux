import { describe, expect, it, vi } from 'vitest';
import { createAdminApp, route, tokenMatches } from '../../../src/api/admin';
import type { TopicAdmin } from '../../../src/hedera/hcs/topic';

const KEY = '0x' + '11'.repeat(32);
const baseEnv = {
  ADMIN_TOKEN: 's3cret',
  HEDERA_NETWORK: 'testnet',
  HEDERA_ACCOUNT_ID: '0.0.1234',
  HEDERA_PRIVATE_KEY: KEY,
};
const auth = { authorization: 'Bearer s3cret' };

function setup(env: Record<string, string | undefined> = baseEnv) {
  const createTopic = vi.fn<TopicAdmin['createTopic']>(async () => '0.0.9999');
  const submitRaw = vi.fn<TopicAdmin['submitRaw']>(async () => ({ sequenceNumber: 1 }));
  const topicAdmin = vi.fn(() => ({ createTopic, submitRaw }));
  const fetch = vi.fn(async () => Response.json({ balance: { balance: 250_000_000 } }));
  const app = createAdminApp({
    env: () => env,
    topicAdmin,
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => new Date('2026-12-05T00:00:00Z'),
  });
  return { app, createTopic, submitRaw, topicAdmin, fetch };
}

describe('admin auth', () => {
  it('is mounted at /admin', () => expect(route.basePath).toBe('/admin'));

  it('403 admin_token_required when ADMIN_TOKEN is unset', async () => {
    const { app, topicAdmin } = setup({ ...baseEnv, ADMIN_TOKEN: undefined });
    const res = await app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'admin_token_required' });
    expect(topicAdmin).not.toHaveBeenCalled();
  });

  it('401 on a wrong or missing token', async () => {
    const { app, topicAdmin } = setup();
    for (const headers of [{ authorization: 'Bearer nope' }, {}] as Record<string, string>[]) {
      expect((await app.request('/hcs/topic', { method: 'POST', headers })).status).toBe(401);
      expect((await app.request('/hcs/status', { headers })).status).toBe(401);
    }
    expect(topicAdmin).not.toHaveBeenCalled();
  });

  it('tokenMatches compares exactly', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abc', 'abcd')).toBe(false);
  });
});

describe('POST /admin/hcs/topic', () => {
  it('creates the topic, publishes hello, returns next steps', async () => {
    const { app, createTopic, submitRaw, topicAdmin } = setup();
    const res = await app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(res.status).toBe(200);
    expect(topicAdmin).toHaveBeenCalledWith('testnet', '0.0.1234', KEY);
    expect(createTopic).toHaveBeenCalledWith('phlux decisions v1', { adminKey: false });
    const sent = JSON.parse(new TextDecoder().decode(submitRaw.mock.calls[0]![1]));
    expect(sent).toEqual({
      v: 1,
      kind: 'hello',
      agent: 'phlux.eth',
      ts: '2026-12-05T00:00:00.000Z',
    });
    expect(await res.json()).toMatchObject({
      topicId: '0.0.9999',
      network: 'testnet',
      hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.9999',
      hello: { published: true, sequenceNumber: 1 },
      next: 'set HCS_TOPIC_ID=0.0.9999 in Vercel and redeploy',
    });
  });

  it('409 topic_exists when HCS_TOPIC_ID is set, unless force=true', async () => {
    const { app, createTopic } = setup({ ...baseEnv, HCS_TOPIC_ID: '0.0.5' });
    const res = await app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'topic_exists', topicId: '0.0.5' });
    expect(createTopic).not.toHaveBeenCalled();
    const forced = await app.request('/hcs/topic?force=true&adminKey=true', {
      method: 'POST',
      headers: auth,
    });
    expect(forced.status).toBe(200);
    expect(createTopic).toHaveBeenCalledWith('phlux decisions v1', { adminKey: true });
  });

  it('503 without Hedera credentials', async () => {
    const { app } = setup({ ADMIN_TOKEN: 's3cret' });
    const res = await app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(res.status).toBe(503);
  });

  it('still returns the topic id if the hello fails; 502 if create fails', async () => {
    const s = setup();
    s.submitRaw.mockRejectedValueOnce(new Error('busy'));
    const res = await s.app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(await res.json()).toMatchObject({ topicId: '0.0.9999', hello: { published: false } });
    s.createTopic.mockRejectedValueOnce(new Error('INSUFFICIENT_PAYER_BALANCE'));
    const bad = await s.app.request('/hcs/topic', { method: 'POST', headers: auth });
    expect(bad.status).toBe(502);
    expect(await bad.json()).toMatchObject({ error: 'topic_create_failed' });
  });
});

describe('GET /admin/hcs/status', () => {
  it('reports network, topic and mirror balance', async () => {
    const { app, fetch } = setup({ ...baseEnv, HCS_TOPIC_ID: '0.0.5' });
    const res = await app.request('/hcs/status', { headers: auth });
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledWith(
      'https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.1234',
      expect.anything(),
    );
    expect(await res.json()).toEqual({
      network: 'testnet',
      operator: {
        accountId: '0.0.1234',
        hasKey: true,
        balance: { tinybars: 250_000_000, hbar: 2.5 },
      },
      topicId: '0.0.5',
      topicUrl: 'https://hashscan.io/testnet/topic/0.0.5',
    });
  });

  it('reports a mirror failure without throwing', async () => {
    const s = setup();
    s.fetch.mockResolvedValueOnce(new Response('x', { status: 500 }));
    const body = (await (await s.app.request('/hcs/status', { headers: auth })).json()) as {
      operator: { balance: unknown; balanceError: string };
      topicId: unknown;
    };
    expect(body.operator).toMatchObject({ balance: null, balanceError: 'mirror 500' });
    expect(body.topicId).toBeNull();
  });
});
