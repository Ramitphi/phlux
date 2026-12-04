import { describe, expect, it, vi } from 'vitest';
import { createAgentsApp, route } from '../../src/api/agents';
import { EnsError, type ResolvedAgent } from '../../src/ens';

const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as const;
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('/v1/agents', () => {
  it('is discovered at /v1/agents', () => {
    expect(route.basePath).toBe('/v1/agents');
  });

  it('GET resolves via ENS; 404 when the name has no records', async () => {
    const resolve = vi.fn(async (n: string): Promise<ResolvedAgent> => ({
      name: `${n}.phluxtrade.eth`,
      found: n === 'alice',
      addresses: {},
      texts: n === 'alice' ? { 'phlux.hcs.topic': '0.0.7' } : ({} as Record<string, string>),
    }));
    const app = createAgentsApp({ env: {}, resolve });
    const ok = await app.request('/alice');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ texts: { 'phlux.hcs.topic': '0.0.7' } });
    expect((await app.request('/bob')).status).toBe(404);
  });

  it('POST validates the body', async () => {
    const res = await createAgentsApp({ env: {} }).request(
      '/',
      post({ handle: 'x', owner: 'nope' }),
    );
    expect(res.status).toBe(400);
  });

  it('POST defaults to a dry run and returns the predicted name + records', async () => {
    const register = vi.fn(async () => ({
      name: 'alice.phluxtrade.eth',
      resolver: OWNER,
      to: OWNER,
      data: '0x' as const,
      calls: 1,
      live: false,
    }));
    const app = createAgentsApp({ env: { PUBLIC_BASE_URL: 'https://p.example' }, register });
    const res = await app.request('/', post({ handle: 'Alice', owner: OWNER }));
    expect(res.status).toBe(200);
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ handle: 'alice', dryRun: true }),
    );
    expect(await res.json()).toMatchObject({
      name: 'alice.phluxtrade.eth',
      records: { texts: { 'agent-endpoint[web]': 'https://p.example/v1' } },
    });
  });

  it('POST maps ENS errors to status codes', async () => {
    const register = vi.fn(async () => {
      throw new EnsError('live_disabled', 'no');
    });
    const res = await createAgentsApp({ env: {}, register }).request(
      '/',
      post({ handle: 'alice', owner: OWNER, dryRun: false }),
    );
    expect(res.status).toBe(403);
  });
});
