import { describe, expect, it, vi } from 'vitest';
import type { ChainKey } from '@phlux/config';
import { createPreviewApp, rateLimiter, route } from '../../src/api/preview';
import type { PipelineDeps } from '../../src/pipeline';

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
const Q = '/quote?asset=googl&side=buy&notionalUsd=50';

describe('GET /v1/preview/quote', () => {
  it('is discovered at /v1/preview', () => expect(route.basePath).toBe('/v1/preview'));

  it('is free, returns the live pipeline result with preview:true and never logs to HCS', async () => {
    const res = await createPreviewApp({ deps }).request(Q);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      preview: true,
      source: 'live',
      asset: 'GOOGL',
      hcs: { status: 'skipped' },
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it('caps notionalUsd at 100', async () => {
    const res = await createPreviewApp({ deps }).request(
      '/quote?asset=GOOGL&side=buy&notionalUsd=500',
    );
    expect(res.status).toBe(400);
  });

  it('rate-limits per IP', async () => {
    const app = createPreviewApp({ deps, limit: 2 });
    const get = (ip: string) => app.request(Q, { headers: { 'x-forwarded-for': ip } });
    expect((await get('1.1.1.1')).status).toBe(200);
    expect((await get('1.1.1.1')).status).toBe(200);
    expect((await get('1.1.1.1')).status).toBe(429);
    expect((await get('2.2.2.2')).status).toBe(200);
  });

  it('404s when PREVIEW_ENABLED=false', async () => {
    const res = await createPreviewApp({ deps, enabled: () => false }).request(Q);
    expect(res.status).toBe(404);
  });
});

describe('rateLimiter', () => {
  it('resets after the window', () => {
    let t = 0;
    const allow = rateLimiter(1, 1000, () => t);
    expect(allow('a')).toBe(true);
    expect(allow('a')).toBe(false);
    t = 1000;
    expect(allow('a')).toBe(true);
  });
});
