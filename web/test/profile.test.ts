import { describe, expect, it, vi } from 'vitest';
import type { ActivityEntry } from '@/lib/activity';
import {
  availability,
  canUseHandle,
  existingHandle,
  fetchAgent,
  handleFromEns,
  handleStorageKey,
  isHandle,
  prettyJson,
  profileView,
  recentDecisions,
  type ResolvedAgent,
} from '@/lib/profile';

const OWNER = `0x${'ab'.repeat(20)}`;
const VAULT = `0x${'cd'.repeat(20)}`;
const agent = (
  texts: Record<string, string> = {},
  addresses: Record<string, string> = {},
): ResolvedAgent => ({
  name: 'hundi.phluxtrade.eth',
  found: true,
  addresses: { ethereum: OWNER, base: VAULT, arbitrum: VAULT, ...addresses },
  texts,
});

describe('handles', () => {
  it('validates like the agent', () => {
    expect(isHandle('hundi')).toBe(true);
    expect(isHandle('a-1')).toBe(true);
    expect(isHandle('ab')).toBe(false);
    expect(isHandle('Hundi')).toBe(false);
    expect(isHandle('a'.repeat(33))).toBe(false);
    expect(isHandle('no.dots')).toBe(false);
  });
  it('extracts a handle from an ENS name', () => {
    expect(handleFromEns('hundi.phluxtrade.eth')).toBe('hundi');
    expect(handleFromEns('Hundi.PhluxTrade.eth')).toBe('hundi');
    expect(handleFromEns('hundi.other.eth')).toBeNull();
    expect(handleFromEns(undefined)).toBeNull();
  });
  it('prefers the accounts API name over the saved one', () => {
    expect(existingHandle('hundi.phluxtrade.eth', 'saved')).toBe('hundi');
    expect(existingHandle(undefined, 'saved')).toBe('saved');
    expect(existingHandle(undefined, 'x')).toBeNull();
    expect(existingHandle(null, null)).toBeNull();
  });
  it('storage key is per owner, case-insensitive', () => {
    expect(handleStorageKey(OWNER.toUpperCase().replace('0X', '0x'))).toBe(`phlux.handle.${OWNER}`);
  });
});

describe('availability', () => {
  const base = { handle: 'hundi', owner: OWNER };
  it('covers every state', () => {
    expect(availability({ ...base, handle: '', lookup: undefined })).toBe('empty');
    expect(availability({ ...base, handle: 'x!', lookup: undefined })).toBe('invalid');
    expect(availability({ ...base, lookup: undefined })).toBe('checking');
    expect(availability({ ...base, lookup: undefined, error: true })).toBe('error');
    expect(availability({ ...base, lookup: { status: 'not_found' } })).toBe('available');
    expect(availability({ ...base, lookup: { status: 'found', agent: agent() } })).toBe('yours');
    expect(
      availability({
        ...base,
        lookup: { status: 'found', agent: agent({ 'phlux.owner': VAULT }) },
      }),
    ).toBe('taken');
    expect(
      availability({ ...base, owner: undefined, lookup: { status: 'found', agent: agent() } }),
    ).toBe('taken');
  });
  it('phlux.owner wins over the ethereum address, case-insensitively', () => {
    const a = agent(
      { 'phlux.owner': OWNER.toUpperCase().replace('0X', '0x') },
      { ethereum: VAULT },
    );
    expect(availability({ ...base, lookup: { status: 'found', agent: a } })).toBe('yours');
  });
  it('only available or yours can buy', () => {
    expect(['available', 'yours'].every((s) => canUseHandle(s as never))).toBe(true);
    expect(
      ['empty', 'invalid', 'checking', 'taken', 'error'].some((s) => canUseHandle(s as never)),
    ).toBe(false);
  });
});

describe('fetchAgent', () => {
  const res = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  it('maps 404 to not_found and calls the full name', async () => {
    const f = vi.fn(async () => res(404, { error: 'not_found' }));
    await expect(fetchAgent('http://x/', 'hundi', f as never)).resolves.toEqual({
      status: 'not_found',
    });
    expect(f).toHaveBeenCalledWith('http://x/v1/agents/hundi.phluxtrade.eth');
  });
  it('returns the agent when found, throws on other errors', async () => {
    const a = agent();
    await expect(
      fetchAgent('http://x', 'hundi', (async () => res(200, a)) as never),
    ).resolves.toEqual({
      status: 'found',
      agent: a,
    });
    await expect(
      fetchAgent('http://x', 'hundi', (async () => res(502, {})) as never),
    ).rejects.toThrow('502');
    await expect(fetchAgent(undefined, 'hundi')).rejects.toThrow('not set');
  });
});

describe('profileView', () => {
  const texts = {
    description: 'Phlux trading agent hundi.phluxtrade.eth',
    url: 'https://a.example/.well-known/agent.json',
    'agent-endpoint[web]': 'https://a.example/v1',
    'agent-context': '{"name":"hundi","assets":["TSLA"]}',
    'phlux.capabilities': 'quote, rank,trade',
    'phlux.assets': 'TSLA,AAPL',
    'phlux.hcs.topic': '0.0.123',
    'phlux.owner': OWNER,
  };
  it('builds the view from records and deployed flags', () => {
    const v = profileView('hundi', agent(texts), { base: true, arbitrum: false });
    expect(v.ensUrl).toContain('hundi.phluxtrade.eth');
    expect(v.owner).toBe(OWNER);
    expect(v.vault).toBe(VAULT);
    const base = v.chains.find((c) => c.chain === 'base')!;
    expect(base).toMatchObject({ address: VAULT, deployed: true });
    expect(base.href).toMatch(new RegExp(`/address/${VAULT}$`));
    expect(v.chains.find((c) => c.chain === 'arbitrum')!.deployed).toBe(false);
    expect(v.meta.capabilities).toEqual(['quote', 'rank', 'trade']);
    expect(v.meta.assets).toEqual(['TSLA', 'AAPL']);
    expect(v.meta.context).toBe(JSON.stringify({ name: 'hundi', assets: ['TSLA'] }, null, 2));
    expect(v.meta.hcsTopic).toEqual({
      id: '0.0.123',
      href: expect.stringMatching(/testnet\/topic\/0\.0\.123$/),
    });
    expect(v.meta.hederaAccount).toBeNull();
    expect(v.meta.endpointA2a).toBeNull();
  });
  it('handles missing records', () => {
    const v = profileView('hundi', {
      name: 'hundi.phluxtrade.eth',
      found: true,
      addresses: {},
      texts: {},
    });
    expect(v).toMatchObject({ owner: null, vault: null, description: null });
    expect(v.chains.every((c) => c.address === null && c.deployed === null)).toBe(true);
    expect(v.meta.capabilities).toEqual([]);
  });
  it('manager defaults to the parent name, else the phlux.manager record', () => {
    const base = { name: 'hundi.phluxtrade.eth', found: true, addresses: {} };
    expect(profileView('hundi', { ...base, texts: {} }).manager).toEqual({
      name: 'phluxtrade.eth',
      href: 'https://app.ens.domains/phluxtrade.eth',
    });
    expect(
      profileView('hundi', { ...base, texts: { 'phlux.manager': 'mgr.eth' } }).manager.name,
    ).toBe('mgr.eth');
  });
  it('prettyJson falls back to the raw text', () => {
    expect(prettyJson('not json')).toBe('not json');
    expect(prettyJson(undefined)).toBeNull();
  });
});

describe('recentDecisions', () => {
  const e = (seq: number, iso: string, kind = 'decision'): ActivityEntry =>
    ({
      sequenceNumber: seq,
      consensusTimestamp: String(Date.parse(iso) / 1000),
      hashscanUrl: 'https://hashscan.io/testnet/transaction/x',
      message: { kind, ts: iso } as never,
    }) as ActivityEntry;
  it('keeps decisions only, newest first, capped', () => {
    const out = recentDecisions(
      [
        e(1, '2026-12-01T00:00:00Z'),
        e(2, '2026-12-03T00:00:00Z'),
        e(3, '2026-12-02T00:00:00Z', 'ledger'),
      ],
      5,
    );
    expect(out.map((x) => x.sequenceNumber)).toEqual([2, 1]);
    expect(
      recentDecisions([e(1, '2026-12-01T00:00:00Z'), e(2, '2026-12-02T00:00:00Z')], 1),
    ).toHaveLength(1);
  });
});
