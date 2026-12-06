import { decodeFunctionData, toHex, type Address } from 'viem';
import { packetToBytes } from 'viem/ens';
import { describe, expect, it, vi } from 'vitest';
import {
  EVM_CHAINS,
  RESOLVER_ABI,
  TEXT_KEYS,
  agentName,
  buildRecords,
  coinTypeFor,
  registerAgent,
  resolveAgent,
  type EnsReader,
} from '../../src/ens';

const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as Address;
const VAULT = '0x1111111111111111111111111111111111111111' as Address;
const RESOLVER = '0x2a4dF28898223bA336137248892F54622D08b6a4' as Address;

function mockClient(
  texts: Record<string, string> = {},
  addrs: Record<string, Address> = {},
  roles = true,
) {
  return {
    getEnsAddress: vi.fn(async ({ coinType }) => addrs[String(coinType)] ?? null),
    getEnsText: vi.fn(async ({ key }) => texts[key] ?? null),
    getEnsResolver: vi.fn(async () => RESOLVER),
    readContract: vi.fn(async () => roles),
  } satisfies EnsReader;
}
const records = buildRecords({
  handle: 'alice',
  owner: OWNER,
  baseUrl: 'https://phlux.example/',
  addresses: { ethereum: VAULT, base: VAULT },
  hcsTopicId: '0.0.777',
  hederaAccountId: '0.0.42',
  assets: ['GOOGL', 'NVDA'],
});

describe('names + records', () => {
  it('builds subnames under phluxtrade.eth and rejects bad handles', () => {
    expect(agentName('Alice')).toBe('alice.phluxtrade.eth');
    expect(() => agentName('a.b')).toThrow();
  });

  it('uses ENSIP-11 coin types and ENSIP-26 / phlux.* text keys', () => {
    expect(coinTypeFor('ethereum')).toBe(60n);
    expect(coinTypeFor('base')).toBe(2147492101n);
    expect(coinTypeFor('robinhood')).toBe(BigInt(0x80000000 + 4663));
    expect(coinTypeFor('arbitrum')).toBe(BigInt(0x80000000 + 42161));
    expect([...EVM_CHAINS]).toEqual(['ethereum', 'base', 'robinhood', 'arbitrum']);
    expect(records.texts).toMatchObject({
      url: 'https://phlux-kappa.vercel.app/alice',
      'agent-endpoint[a2a]': 'https://phlux.example/.well-known/agent.json',
      'agent-endpoint[web]': 'https://phlux.example/v1',
      'phlux.hcs.topic': '0.0.777',
      'phlux.hedera.account': '0.0.42',
      'phlux.assets': 'GOOGL,NVDA',
      'phlux.owner': OWNER,
    });
    expect(JSON.parse(records.texts[TEXT_KEYS.context]!)).toMatchObject({
      name: 'alice.phluxtrade.eth',
    });
  });
});

describe('resolveAgent', () => {
  it('reads addresses per coin type and text records through ENS', async () => {
    const client = mockClient({ 'phlux.hcs.topic': '0.0.777' }, { '2147492101': VAULT });
    const r = await resolveAgent('alice', client);
    expect(r).toEqual({
      name: 'alice.phluxtrade.eth',
      found: true,
      addresses: { base: VAULT },
      texts: { 'phlux.hcs.topic': '0.0.777' },
    });
  });

  it('reports found:false for an empty name', async () => {
    expect((await resolveAgent('bob.phluxtrade.eth', mockClient())).found).toBe(false);
  });
});

describe('registerAgent', () => {
  const input = { handle: 'alice', owner: OWNER, records };

  it('dry run builds one multicall to the parent resolver and sends nothing', async () => {
    const wallet = { account: { address: OWNER }, sendTransaction: vi.fn() };
    const r = await registerAgent(input, { env: {}, client: mockClient(), wallet });
    expect(r).toMatchObject({
      name: 'alice.phluxtrade.eth',
      to: RESOLVER,
      live: false,
      calls: 2 + 9 + 2 + 1, // 9 texts incl. phlux.manager (WP-54); + reverse record on the parent
    });
    const { functionName, args } = decodeFunctionData({ abi: RESOLVER_ABI, data: r.data });
    expect(functionName).toBe('multicall');
    const first = decodeFunctionData({
      abi: RESOLVER_ABI,
      data: (args as [`0x${string}`[]])[0][0]!,
    });
    expect(first).toMatchObject({
      functionName: 'setAddress',
      args: [expect.any(String), 60n, VAULT.toLowerCase()],
    });
    const calls = (args as [`0x${string}`[]])[0];
    const last = decodeFunctionData({ abi: RESOLVER_ABI, data: calls[calls.length - 1]! });
    expect(last).toEqual({
      functionName: 'setText',
      args: [toHex(packetToBytes('phluxtrade.eth')), `phlux.agent.${OWNER.toLowerCase()}`, 'alice'],
    });
    expect(wallet.sendTransaction).not.toHaveBeenCalled();
  });

  it('refuses to broadcast when ENS_REGISTER_LIVE=false', async () => {
    const wallet = { account: { address: OWNER }, sendTransaction: vi.fn() };
    await expect(
      registerAgent(
        { ...input, dryRun: false },
        { env: { ENS_REGISTER_LIVE: 'false' }, client: mockClient(), wallet },
      ),
    ).rejects.toMatchObject({
      code: 'live_disabled',
    });
    expect(wallet.sendTransaction).not.toHaveBeenCalled();
  });

  it('refuses when the signer lacks resolver roles', async () => {
    const wallet = { account: { address: OWNER }, sendTransaction: vi.fn() };
    const env = { ENS_REGISTER_LIVE: 'true' };
    await expect(
      registerAgent(
        { ...input, dryRun: false },
        { env, client: mockClient({}, {}, false), wallet },
      ),
    ).rejects.toMatchObject({ code: 'signer_not_authorized' });
  });

  it('broadcasts when live is enabled and the signer is authorized', async () => {
    const wallet = {
      account: { address: OWNER },
      sendTransaction: vi.fn(async () => '0xabc' as const),
    };
    const r = await registerAgent(
      { ...input, dryRun: false },
      { env: { ENS_REGISTER_LIVE: 'true' }, client: mockClient(), wallet },
    );
    expect(r).toMatchObject({ live: true, txHash: '0xabc', signer: OWNER });
    expect(wallet.sendTransaction).toHaveBeenCalledWith({ to: RESOLVER, data: r.data });
  });

  it('never overwrites a taken name', async () => {
    const client = mockClient({ 'phlux.owner': VAULT });
    await expect(registerAgent(input, { env: {}, client })).rejects.toMatchObject({
      code: 'name_taken',
    });
  });
});
