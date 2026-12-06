import { describe, expect, it } from 'vitest';
import { createBuyApp, route } from '../../src/api/buy';
import { normalizedEnv, readKey } from '../../src/buy/keys';
import { buyStatus } from '../../src/buy/status';
import { maxPerDay } from '../../src/ens/limits';
import {
  ADMIN,
  ADMIN_KEY,
  AGENT,
  AGENT_KEY,
  FACTORY,
  buyDeps,
  mockRpc,
  signPermit,
} from './helpers';

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', host: 'phlux.test' },
  body: JSON.stringify(body),
});

describe('keys', () => {
  it('accepts keys with or without 0x and never echoes a bad one', () => {
    expect(readKey(AGENT_KEY.slice(2)).address).toBe(AGENT);
    expect(readKey(AGENT_KEY).address).toBe(AGENT);
    expect(readKey(undefined)).toEqual({ configured: false, address: null });
    const bad = readKey('not-a-key');
    expect(bad).toEqual({ configured: true, address: null, error: 'invalid_key' });
    expect(maxPerDay({}, 'VAULTS_MAX_PER_DAY', 20)).toBe(20);
    expect(maxPerDay({ VAULTS_MAX_PER_DAY: '3' }, 'VAULTS_MAX_PER_DAY', 20)).toBe(3);
    expect(normalizedEnv({ AGENT_PRIVATE_KEY: AGENT_KEY.slice(2) }).AGENT_PRIVATE_KEY).toBe(
      AGENT_KEY,
    );
  });
});

describe('buyStatus', () => {
  it('reports addresses, gates, balances and whether the admin key is the factory admin', async () => {
    const { rpc } = mockRpc();
    const s = await buyStatus(
      normalizedEnv({
        AGENT_PRIVATE_KEY: AGENT_KEY.slice(2),
        FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY,
        VAULTS_LIVE: 'true',
        ENS_REGISTER_LIVE: 'false',
      }),
      rpc,
      FACTORY,
    );
    expect(s).toMatchObject({
      agent: AGENT,
      factoryAdmin: { configured: true, address: ADMIN, matchesFactory: true },
      live: { vaults: true, ens: false, execute: true }, // unset = on (WP-45)
      balances: { adminBaseEth: '0.01', agentBaseEth: '0.01', agentEthereumEth: '0.01' },
    });
  });

  it('a malformed key: configured, invalid_key, not echoed', async () => {
    const s = await buyStatus(
      { FACTORY_ADMIN_PRIVATE_KEY: 'zz-secret-zz' },
      mockRpc().rpc,
      FACTORY,
    );
    expect(s.factoryAdmin).toMatchObject({
      configured: true,
      address: null,
      error: 'invalid_key',
      matchesFactory: false,
    });
    expect(JSON.stringify(s)).not.toContain('zz-secret-zz');
    expect(s.agent).toBeNull();
  });
});

describe('/v1/buy route', () => {
  it('is discovered at /v1/buy', () => expect(route.basePath).toBe('/v1/buy'));

  it('400 on a bad body, 401 without a signature', async () => {
    const app = createBuyApp({ deps: () => buyDeps().deps });
    expect((await app.request('/', post({ asset: 'GOOGL' }))).status).toBe(400);
    const res = await app.request('/', post({ asset: 'GOOGL', notionalUsd: 50 }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'unauthorized' });
  });

  it('runs the flow with a permit and uses an https base URL behind the proxy', async () => {
    let seenBase = '';
    const app = createBuyApp({
      deps: ({ baseUrl }) => {
        seenBase = baseUrl;
        return buyDeps({ rpc: mockRpc().rpc }).deps;
      },
      env: {},
    });
    const permit = await signPermit();
    const res = await app.request('/', post({ asset: 'googl', notionalUsd: 50, permit }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      owner: string;
      chain: string;
      steps: Record<string, { status: string }>;
    };
    expect(body).toMatchObject({ owner: permit.owner, chain: 'base' });
    expect(Object.keys(body.steps)).toEqual(['vault', 'ens', 'fund', 'trade']);
    expect(seenBase).toBe('https://phlux.test');
  });

  it('400 insufficient_funds with a readable message when wallet + vault < notional (WP-49)', async () => {
    const { rpc, send } = mockRpc({ ownerCash: 0n });
    const app = createBuyApp({ deps: () => buyDeps({ rpc }).deps, env: {} });
    const permit = await signPermit();
    const res = await app.request('/', post({ asset: 'GOOGL', notionalUsd: 50, permit }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: 'insufficient_funds',
      message: expect.stringMatching(/Nothing was moved/),
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("accepts the web's exact permit shape (signature, decimal strings); nonce mismatch → 400", async () => {
    const app = createBuyApp({ deps: () => buyDeps({ rpc: mockRpc().rpc }).deps, env: {} });
    const permit = await signPermit(); // {token, owner, spender, value, nonce, deadline, signature}
    expect(Object.keys(permit).sort()).toEqual([
      'deadline',
      'nonce',
      'owner',
      'signature',
      'spender',
      'token',
      'value',
    ]);
    const ok = await app.request(
      '/',
      post({ asset: 'GOOGL', notionalUsd: 50, chain: 'base', permit }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ owner: permit.owner });
    const bad = await app.request(
      '/',
      post({ asset: 'GOOGL', notionalUsd: 50, permit: { ...permit, nonce: '7' } }),
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'permit_nonce_mismatch' });
    const none = await app.request(
      '/',
      post({ asset: 'GOOGL', notionalUsd: 50, permit: { ...permit, signature: undefined } }),
    );
    expect(none.status).toBe(400);
  });

  it('GET /status never returns key material', async () => {
    const app = createBuyApp({ rpc: mockRpc().rpc, env: { AGENT_PRIVATE_KEY: AGENT_KEY } });
    const res = await app.request('/status');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(AGENT);
    expect(text).not.toContain(AGENT_KEY.slice(2));
  });
});
