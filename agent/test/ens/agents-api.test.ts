import { describe, expect, it, vi } from 'vitest';
import { createAgentsApp, route, tokenMatches } from '../../src/api/agents';
import { EnsError, type ResolvedAgent } from '../../src/ens';

const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as const;
const VAULT = '0x3333333333333333333333333333333333333333' as const;
const vaultOf = async () => VAULT; // keeps tests offline (no predictVault RPC)
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const authed = (init: ReturnType<typeof post>, token: string) => ({
  ...init,
  headers: { ...init.headers, authorization: `Bearer ${token}` },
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

  it('GET adds what the profile page needs: handle, owner, vault', async () => {
    const owner = '0x02f9be9D8844aFe421fE622025956340963E7a22';
    const vault = '0x23827F11B22d74e849D0835a0cB043Ef2fBe7F77';
    const resolve = async (): Promise<ResolvedAgent> => ({
      name: 'alice.phluxtrade.eth',
      found: true,
      addresses: { ethereum: owner, base: vault, robinhood: vault },
      texts: { 'phlux.owner': owner, url: 'https://phlux-kappa.vercel.app/alice' },
    });
    const res = await createAgentsApp({ env: {}, resolve }).request('/alice');
    expect(await res.json()).toMatchObject({
      name: 'alice.phluxtrade.eth',
      handle: 'alice',
      owner,
      vault,
      addresses: { ethereum: owner, base: vault, robinhood: vault },
      texts: { url: 'https://phlux-kappa.vercel.app/alice' },
    });
  });

  it('GET /by-owner/:owner -> { name } | 404 | 400', async () => {
    const owner = '0x02f9be9D8844aFe421fE622025956340963E7a22';
    const findName = vi.fn(async (o: string) =>
      o.toLowerCase() === owner.toLowerCase() ? 'alice.phluxtrade.eth' : null,
    );
    const app = createAgentsApp({ env: {}, findName });
    const ok = await app.request(`/by-owner/${owner}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ name: 'alice.phluxtrade.eth' });
    expect((await app.request(`/by-owner/0x${'1'.repeat(40)}`)).status).toBe(404);
    expect((await app.request('/by-owner/nope')).status).toBe(400);
    const down = createAgentsApp({
      env: {},
      findName: async () => Promise.reject(new Error('rpc')),
    });
    expect((await down.request(`/by-owner/${owner}`)).status).toBe(502);
  });

  it('POST validates the body', async () => {
    const res = await createAgentsApp({ env: {}, vaultOf }).request(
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
    const app = createAgentsApp({
      env: { PUBLIC_BASE_URL: 'https://p.example' },
      register,
      vaultOf,
    });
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
    const res = await createAgentsApp({
      env: { ADMIN_TOKEN: 'sekret' },
      register,
      vaultOf,
    }).request('/', authed(post({ handle: 'alice', owner: OWNER, dryRun: false }), 'sekret'));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'live_disabled' });
  });

  describe('live registration auth', () => {
    const live = post({ handle: 'alice', owner: OWNER, dryRun: false });
    const mk = (env: Record<string, string>) => {
      const register = vi.fn(async () => ({
        name: 'alice.phluxtrade.eth',
        resolver: OWNER,
        to: OWNER,
        data: '0x' as const,
        calls: 1,
        live: true,
      }));
      return { register, app: createAgentsApp({ env, register, vaultOf }) };
    };

    it('refuses with 403 admin_token_required when ADMIN_TOKEN is unset', async () => {
      const { app, register } = mk({});
      const res = await app.request('/', authed(live, 'anything'));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'admin_token_required' });
      expect(register).not.toHaveBeenCalled();
    });

    it('401 without or with a wrong bearer token', async () => {
      const { app, register } = mk({ ADMIN_TOKEN: 'sekret' });
      expect((await app.request('/', live)).status).toBe(401);
      expect((await app.request('/', authed(live, 'wrong'))).status).toBe(401);
      expect((await app.request('/', authed(live, 'sekret-longer'))).status).toBe(401);
      expect(register).not.toHaveBeenCalled();
    });

    it('registers with the right bearer token', async () => {
      const { app, register } = mk({ ADMIN_TOKEN: 'sekret' });
      const res = await app.request('/', authed(live, 'sekret'));
      expect(res.status).toBe(200);
      expect(register).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
    });

    it('dry runs need no token', async () => {
      const { app, register } = mk({ ADMIN_TOKEN: 'sekret' });
      const res = await app.request('/', post({ handle: 'alice', owner: OWNER }));
      expect(res.status).toBe(200);
      expect(register).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
    });

    it('tokenMatches compares exactly', () => {
      expect(tokenMatches('a', 'a')).toBe(true);
      expect(tokenMatches('a', 'b')).toBe(false);
      expect(tokenMatches('', '')).toBe(false);
    });
  });

  describe('records', () => {
    const mk = () => {
      const register = vi.fn(async () => ({
        name: 'alice.phluxtrade.eth',
        resolver: OWNER,
        to: OWNER,
        data: '0x' as const,
        calls: 1,
        live: false,
      }));
      return createAgentsApp({ env: {}, register, vaultOf });
    };

    it('default to the owner vault on vault chains; ethereum stays the owner', async () => {
      const res = await mk().request('/', post({ handle: 'alice', owner: OWNER }));
      expect(((await res.json()) as { records: { addresses: object } }).records.addresses).toEqual({
        ethereum: OWNER,
        base: VAULT,
        robinhood: VAULT,
        arbitrum: VAULT,
      });
    });

    it('explicit addresses win', async () => {
      const res = await mk().request(
        '/',
        post({ handle: 'alice', owner: OWNER, addresses: { base: OWNER } }),
      );
      expect(((await res.json()) as { records: { addresses: object } }).records.addresses).toEqual({
        base: OWNER,
      });
    });

    it('use https from x-forwarded-proto when PUBLIC_BASE_URL is unset', async () => {
      const init = post({ handle: 'alice', owner: OWNER });
      const res = await mk().request('http://phlux.vercel.app/', {
        ...init,
        headers: { ...init.headers, 'x-forwarded-proto': 'https', host: 'phlux.vercel.app' },
      });
      expect(await res.json()).toMatchObject({
        records: { texts: { 'agent-endpoint[web]': 'https://phlux.vercel.app/v1' } },
      });
    });
  });
});
