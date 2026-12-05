import { describe, expect, it, vi } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';
import { createAgentsApp, type AgentsDeps } from '../../src/api/agents';
import { RegistrationLimiter, maxPerDay } from '../../src/api/agents/limits';
import { EnsError, type RegisterInput } from '../../src/ens';
import { NOW, VAULT, signed } from '../accounts/helpers';

const TX = `0x${'ab'.repeat(32)}` as const;
const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

function mk(over: Partial<AgentsDeps> = {}, env: Record<string, string> = {}) {
  const register = vi.fn(async (i: RegisterInput) => ({
    name: `${i.handle}.phluxtrade.eth`,
    resolver: VAULT,
    to: VAULT,
    data: '0x' as const,
    calls: 1,
    live: i.dryRun === false,
    ...(i.dryRun === false ? { txHash: TX } : {}),
  }));
  const app = createAgentsApp({
    env: { ENS_REGISTER_LIVE: 'true', PUBLIC_BASE_URL: 'https://api.test', ...env },
    register,
    vaultOf: async () => VAULT,
    now: () => NOW,
    ...over,
  });
  return { app, register };
}

const liveBody = async (handle = 'alice', key = generatePrivateKey(), nonce = 'abcdef1234') => {
  const auth = await signed('register', key, NOW, nonce);
  return { handle, owner: auth.owner, dryRun: false, auth };
};

describe('POST /v1/agents owner-signed live registration', () => {
  it('registers with a valid owner signature and returns tx + ENS links', async () => {
    const { app, register } = mk();
    const body = await liveBody();
    const res = await app.request('/', post(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'sent',
      txHash: TX,
      txUrl: `https://etherscan.io/tx/${TX}`,
      name: 'alice.phluxtrade.eth',
      ensUrl: 'https://app.ens.domains/alice.phluxtrade.eth',
      records: { addresses: { base: VAULT } },
    });
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
  });

  it('401 when auth.owner differs from owner', async () => {
    const { app, register } = mk();
    const body = await liveBody();
    const res = await app.request('/', post({ ...body, owner: VAULT }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'owner_mismatch' });
    expect(register).not.toHaveBeenCalled();
  });

  it('401 for a signature over another action, and on nonce replay', async () => {
    const { app } = mk();
    const auth = await signed('open');
    const res = await app.request(
      '/',
      post({ handle: 'alice', owner: auth.owner, dryRun: false, auth }),
    );
    expect(res.status).toBe(401);
    const body = await liveBody('bobby');
    expect((await app.request('/', post(body))).status).toBe(200);
    const again = await app.request('/', post(body));
    expect(again.status).toBe(401);
    expect(await again.json()).toMatchObject({ error: 'replayed' });
  });

  it('403 live_off when ENS_REGISTER_LIVE is not true', async () => {
    const { app, register } = mk({}, { ENS_REGISTER_LIVE: 'false' });
    const res = await app.request('/', post(await liveBody()));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'live_off' });
    expect(register).not.toHaveBeenCalled();
  });

  it('429 on a second registration by the same owner the same day', async () => {
    const { app } = mk();
    const key = generatePrivateKey();
    expect((await app.request('/', post(await liveBody('alice', key, 'nonce00001')))).status).toBe(
      200,
    );
    const res = await app.request('/', post(await liveBody('alice2', key, 'nonce00002')));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: 'rate_limited' });
  });

  it('429 once the global daily budget is spent; admin bearer bypasses it', async () => {
    const { app } = mk({ limiter: new RegistrationLimiter(1) }, { ADMIN_TOKEN: 'sekret' });
    expect((await app.request('/', post(await liveBody('alice')))).status).toBe(200);
    expect((await app.request('/', post(await liveBody('bobby')))).status).toBe(429);
    const admin = await app.request(
      '/',
      post({ handle: 'carol', owner: VAULT, dryRun: false }, { authorization: 'Bearer sekret' }),
    );
    expect(admin.status).toBe(200);
  });

  it('409 name_taken frees the rate-limit slot', async () => {
    let taken = true;
    const register = vi.fn(async (i: RegisterInput) => {
      if (taken) throw new EnsError('name_taken', 'already registered');
      return {
        name: `${i.handle}.phluxtrade.eth`,
        resolver: VAULT,
        to: VAULT,
        data: '0x' as const,
        calls: 1,
        live: true,
        txHash: TX,
      };
    });
    const { app } = mk({ register });
    const key = generatePrivateKey();
    const res = await app.request('/', post(await liveBody('alice', key, 'nonce00001')));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'name_taken' });
    taken = false;
    expect((await app.request('/', post(await liveBody('alice2', key, 'nonce00002')))).status).toBe(
      200,
    );
  });
});

describe('POST /v1/agents records', () => {
  it('defaults addresses to the owner vault (dry run too); ethereum stays the owner', async () => {
    const { app } = mk();
    const owner = (await signed('register')).owner;
    const res = await app.request('/', post({ handle: 'alice', owner }));
    expect(res.status).toBe(200);
    const { records } = (await res.json()) as { records: { addresses: Record<string, string> } };
    expect(records.addresses).toEqual({
      ethereum: owner,
      base: VAULT,
      robinhood: VAULT,
      arbitrum: VAULT,
    });
  });

  it('explicit addresses win', async () => {
    const { app } = mk();
    const owner = (await signed('register')).owner;
    const res = await app.request(
      '/',
      post({ handle: 'alice', owner, addresses: { base: owner } }),
    );
    const { records } = (await res.json()) as { records: { addresses: Record<string, string> } };
    expect(records.addresses).toEqual({ base: owner });
  });

  it('builds https URLs from x-forwarded-proto when PUBLIC_BASE_URL is unset', async () => {
    const { app } = mk({ env: {} });
    const owner = (await signed('register')).owner;
    const res = await app.request(
      'http://phlux.vercel.app/',
      post({ handle: 'alice', owner }, { 'x-forwarded-proto': 'https', host: 'phlux.vercel.app' }),
    );
    expect(await res.json()).toMatchObject({
      records: { texts: { 'agent-endpoint[web]': 'https://phlux.vercel.app/v1' } },
    });
  });

  it('ENS_MAX_REGISTRATIONS_PER_DAY parses with a default of 10', () => {
    expect(maxPerDay({})).toBe(10);
    expect(maxPerDay({ ENS_MAX_REGISTRATIONS_PER_DAY: '3' })).toBe(3);
    expect(maxPerDay({ ENS_MAX_REGISTRATIONS_PER_DAY: 'x' })).toBe(10);
  });
});
