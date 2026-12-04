import { describe, expect, it } from 'vitest';
import { app } from '../src/vercel';

describe('vercel entry', () => {
  it('serves GET /health through app.fetch', async () => {
    const res = await app.fetch(new Request('https://phlux-agent.vercel.app/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, service: 'phlux-agent' });
  });
});
