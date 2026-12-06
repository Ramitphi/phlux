/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON assertions in tests */
import { decodeFunctionData, toHex, type Address } from 'viem';
import { packetToBytes } from 'viem/ens';
import { describe, expect, it, vi } from 'vitest';
import { createEnsManagerApp, route } from '../../src/api/ens-manager';
import { RESOLVER_ABI, type EnsReader, type EnsWriter } from '../../src/ens';
import { MANAGER_DESCRIPTION, MANAGER_TEXT_KEYS } from '../../src/ens/manager';

const AGENT = '0xde6e8c99a59d3d1eb031f780e88e38f843939bb6' as Address;
const RESOLVER = '0x2a4dF28898223bA336137248892F54622D08b6a4' as Address;
const base = {
  ADMIN_TOKEN: 's3cret',
  PHLUX_AGENT_ADDRESS: AGENT,
  PUBLIC_BASE_URL: 'https://api.phlux.trade',
  PUBLIC_WEB_URL: 'https://phlux.trade',
  HEDERA_ACCOUNT_ID: '0.0.10977024',
  HCS_TOPIC_ID: '0.0.10978123',
};
const client = () =>
  ({
    getEnsAddress: vi.fn(),
    getEnsText: vi.fn(),
    getEnsResolver: vi.fn(async () => RESOLVER),
    readContract: vi.fn(async () => true),
  }) satisfies EnsReader;
const wallet = (): EnsWriter => ({
  account: { address: AGENT },
  sendTransaction: vi.fn(async () => `0x${'ab'.repeat(32)}` as const),
});
const req = (body?: unknown, token = 's3cret') => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function setup(env: Record<string, string> = base) {
  const c = client();
  const w = wallet();
  const app = createEnsManagerApp({ env: () => env, deps: { client: c, wallet: w } });
  return { app, c, w };
}

describe('POST /admin/ens/manager', () => {
  it('is discovered at /admin/ens', () => expect(route.basePath).toBe('/admin/ens'));

  it('needs ADMIN_TOKEN (403 unset, 401 wrong)', async () => {
    expect((await setup({ ...base, ADMIN_TOKEN: '' }).app.request('/manager', req())).status).toBe(
      403,
    );
    expect((await setup().app.request('/manager', req({}, 'nope'))).status).toBe(401);
  });

  it('dry run by default: returns calldata and records, sends nothing', async () => {
    const { app, w } = setup();
    const res = await app.request('/manager', req());
    expect(res.status).toBe(200);
    const j: any = await res.json();
    expect(j).toMatchObject({ name: 'phluxtrade.eth', to: RESOLVER, live: false });
    expect(j.txHash).toBeUndefined();
    expect(w.sendTransaction).not.toHaveBeenCalled();
    expect(j.records.texts).toMatchObject({
      description: MANAGER_DESCRIPTION,
      url: 'https://phlux.trade',
      'agent-endpoint[web]': 'https://api.phlux.trade/v1',
      'agent-endpoint[a2a]': 'https://api.phlux.trade/.well-known/agent.json',
      'phlux.hedera.account': '0.0.10977024',
      'phlux.hcs.topic': '0.0.10978123',
    });
    const ctx = JSON.parse(j.records.texts['agent-context']);
    expect(ctx).toMatchObject({ role: 'fund manager', vaults: '<handle>.phluxtrade.eth' });
    expect(ctx.venues).toContain('uniswap');
  });

  it('calldata writes only the intended keys, all on the parent, plus the ETH address', async () => {
    const j: any = await (await setup().app.request('/manager', req())).json();
    const { args } = decodeFunctionData({ abi: RESOLVER_ABI, data: j.data });
    const dns = toHex(packetToBytes('phluxtrade.eth'));
    const keys: string[] = [];
    for (const call of args[0] as `0x${string}`[]) {
      const d = decodeFunctionData({ abi: RESOLVER_ABI, data: call });
      expect((d.args as unknown as unknown[])[0]).toBe(dns);
      if (d.functionName === 'setText') keys.push((d.args as unknown as string[])[1]!);
      else {
        expect(d.functionName).toBe('setAddress');
        expect((d.args as unknown as unknown[])[1]).toBe(60n);
        expect(((d.args as unknown as string[])[2] as string).toLowerCase()).toBe(AGENT);
      }
    }
    expect(keys.sort()).toEqual([...MANAGER_TEXT_KEYS].sort());
    expect(keys.some((k) => k.startsWith('phlux.agent.'))).toBe(false);
    expect(j.calls).toBe(MANAGER_TEXT_KEYS.length + 1);
  });

  it('live only with {live:true} and ENS_REGISTER_LIVE != "false"', async () => {
    const off = setup({ ...base, ENS_REGISTER_LIVE: 'false' });
    expect((await off.app.request('/manager', req({ live: true }))).status).toBe(403);
    expect(off.w.sendTransaction).not.toHaveBeenCalled();

    const on = setup();
    const j: any = await (await on.app.request('/manager', req({ live: true }))).json();
    expect(on.w.sendTransaction).toHaveBeenCalledOnce();
    expect(j.live).toBe(true);
    expect(j.etherscan).toBe(`https://etherscan.io/tx/0x${'ab'.repeat(32)}`);
  });

  it('503 when the signer lacks resolver roles; 503 without an agent address', async () => {
    const s = setup();
    s.c.readContract.mockResolvedValueOnce(false);
    expect((await s.app.request('/manager', req({ live: true }))).status).toBe(503);
    expect(s.w.sendTransaction).not.toHaveBeenCalled();
    const none = setup({ ...base, PHLUX_AGENT_ADDRESS: '' });
    expect((await none.app.request('/manager', req())).status).toBe(503);
  });
});
