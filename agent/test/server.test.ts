import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/server';

const fixtures = (p: string) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

describe('server', () => {
  it('GET /health reports ok and discovered plugins', async () => {
    const app = await createApp({
      roots: { venues: fixtures('venues'), reference: fixtures('reference'), api: fixtures('api') },
    });
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      service: 'phlux-agent',
      venues: ['uniswap'],
      references: [{ id: 'fake', available: false }],
      routes: ['/echo'],
    });
  });

  it('mounts discovered api routes', async () => {
    const app = await createApp({ roots: { api: fixtures('api') } });
    const res = await app.request('/echo');
    expect(await res.text()).toBe('echo');
  });
});
