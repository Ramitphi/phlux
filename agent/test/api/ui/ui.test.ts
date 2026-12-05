import { describe, expect, it, vi } from 'vitest';
import type { ChainKey } from '@phlux/config';
import { createUiApp, route } from '../../../src/api/ui';
import type { TopicEntry } from '../../../src/hedera/hcs/mirror';
import { DEFAULT_POLICY, type PipelineDeps } from '../../../src/pipeline';
import { createApp } from '../../../src/server';

const publish = vi.fn();
const deps = (): PipelineDeps => ({
  venues: async () => [
    {
      kind: 'uniswap',
      supports: (c: ChainKey) => c === 'base',
      quote: async (r) => ({
        venue: 'uniswap',
        chain: r.token.chain,
        token: r.token,
        side: r.side,
        amountIn: r.amountIn,
        amountOut: '1',
        avgPrice: 300,
        gasUsd: 0.01,
        quotedAt: new Date().toISOString(),
      }),
    },
  ],
  references: async () => [],
  hcs: { dryRun: false, publish },
  topicId: '0.0.7',
});
const post = (body: unknown, ip = '1.1.1.1') => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
});
const entry = (seq: number): TopicEntry => ({
  topicId: '0.0.99',
  sequenceNumber: seq,
  consensusTimestamp: `1700000000.00000000${seq}`,
  message: { kind: 'ledger' } as unknown as TopicEntry['message'],
});
const app = (o: Parameters<typeof createUiApp>[0] = {}) =>
  createUiApp({ llm: null, deps, env: () => ({}), ...o });

describe('/v1/ui', () => {
  it('is discovered at /v1/ui', () => expect(route.basePath).toBe('/v1/ui'));

  describe('POST /ask', () => {
    it('runs the planner on the live pipeline, free, without HCS logging', async () => {
      const res = await app().request('/ask', post({ text: 'buy $50 of googl' }));
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, any>;
      expect(body.intent).toMatchObject({ asset: 'GOOGL', side: 'buy', notionalUsd: 50 });
      expect(body.result.ranked.length).toBeGreaterThan(0);
      expect(typeof body.explanation).toBe('string');
      expect(body.llm).toMatchObject({ model: null, used: false });
      expect(publish).not.toHaveBeenCalled();
    });

    it('UI_LOG_HCS=true logs the decision to HCS', async () => {
      publish.mockClear();
      const res = await app({ env: () => ({ UI_LOG_HCS: 'true' }) }).request(
        '/ask',
        post({ text: 'buy $50 of googl' }, '2.2.2.2'),
      );
      expect(res.status).toBe(200);
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it('400 notional_too_large above $100 before quoting', async () => {
      const venues = vi.fn(async () => []);
      const res = await app({ deps: () => ({ ...deps(), venues }) }).request(
        '/ask',
        post({ text: 'buy $5000 of googl' }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'notional_too_large', maxUsd: 100 });
      expect(venues).not.toHaveBeenCalled();
    });

    it('400 on a bad body, 422 on an unknown asset', async () => {
      expect((await app().request('/ask', post({ message: 'x' }))).status).toBe(400);
      const res = await app().request('/ask', post({ text: 'buy $10 of dogecoinz' }));
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: 'unknown_asset' });
    });

    it('rate-limits ask at 10/min per IP', async () => {
      const a = app();
      for (let i = 0; i < 10; i++) {
        expect((await a.request('/ask', post({}, '9.9.9.9'))).status).toBe(400);
      }
      expect((await a.request('/ask', post({}, '9.9.9.9'))).status).toBe(429);
      expect((await a.request('/ask', post({}, '8.8.8.8'))).status).toBe(400);
    });
  });

  describe('GET /activity', () => {
    it('no HCS_TOPIC_ID → empty list', async () => {
      const res = await app({ env: () => ({ HEDERA_NETWORK: 'testnet' }) }).request('/activity');
      expect(await res.json()).toEqual({
        network: 'testnet',
        topicId: null,
        topicUrl: null,
        entries: [],
      });
    });

    it('reads the topic newest first with HashScan links', async () => {
      const read = vi.fn(async () => [entry(1), entry(3), entry(2)]);
      const res = await app({
        env: () => ({ HCS_TOPIC_ID: '0.0.99', HEDERA_NETWORK: 'mainnet' }),
        readTopic: read,
      }).request('/activity?limit=2');
      expect(read).toHaveBeenCalledWith('0.0.99', { network: 'mainnet', limit: 2, order: 'desc' });
      const body = (await res.json()) as Record<string, any>;
      expect(body).toMatchObject({
        network: 'mainnet',
        topicId: '0.0.99',
        topicUrl: 'https://hashscan.io/mainnet/topic/0.0.99',
      });
      expect(body.entries.map((e: any) => e.sequenceNumber)).toEqual([3, 2]);
      expect(body.entries[0].hashscanUrl).toBe(
        'https://hashscan.io/mainnet/transaction/1700000000.000000003',
      );
    });

    it('400 on a bad limit, 502 when the mirror fails', async () => {
      expect((await app().request('/activity?limit=0')).status).toBe(400);
      const res = await app({
        env: () => ({ HCS_TOPIC_ID: '0.0.99' }),
        readTopic: async () => {
          throw new Error('boom');
        },
      }).request('/activity');
      expect(res.status).toBe(502);
    });
  });

  it('GET /policy returns defaults and live flags', async () => {
    const res = await app({
      env: () => ({ ORDERS_LIVE: 'true', HEDERA_NETWORK: 'mainnet' }),
    }).request('/policy');
    expect(await res.json()).toEqual({
      defaults: JSON.parse(JSON.stringify(DEFAULT_POLICY)),
      previewMaxUsd: 100,
      live: { orders: true, ensRegister: true }, // ENS live unset = on (WP-45)
      hederaNetwork: 'mainnet',
    });
  });

  it('UI_ENABLED=false → 404 on every route', async () => {
    const a = app({ env: () => ({ UI_ENABLED: 'false' }) });
    for (const [path, init] of [
      ['/ask', post({ text: 'buy googl' })],
      ['/activity', undefined],
      ['/policy', undefined],
    ] as const) {
      expect((await a.request(path, init)).status).toBe(404);
    }
  });

  it('does not intercept sibling paths like /portfolio', async () => {
    const res = await app({ env: () => ({ UI_ENABLED: 'false' }) }).request('/portfolio');
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('not_found');
  });
});

describe('CORS', () => {
  it('answers preflight and exposes payment headers on the assembled app', async () => {
    const server = await createApp();
    const pre = await server.request('/v1/ui/ask', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://phlux.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
    const res = await server.request('/v1/ui/policy', { headers: { origin: 'https://x.test' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-expose-headers')).toContain('payment-required');
  });
});
