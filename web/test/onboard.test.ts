import { describe, expect, it } from 'vitest';
import {
  HEDERA_ACCOUNT_KEY,
  buildDryRunBody,
  checkAvailability,
  ensAppLink,
  explainError,
  previewAgent,
  readHederaAccount,
  recordRows,
  vaultFactory,
} from '@/lib/onboard';
import { AgentApiError } from '@/lib/policy';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const json =
  (status: number, body: unknown): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });

describe('onboard helpers', () => {
  it('builds a dry-run body with the owner on every EVM chain', () => {
    expect(buildDryRunBody('alice', OWNER)).toEqual({
      handle: 'alice',
      owner: OWNER,
      dryRun: true,
      addresses: { ethereum: OWNER, base: OWNER, robinhood: OWNER, arbitrum: OWNER },
    });
    expect(buildDryRunBody('alice', OWNER, '0.0.123').hederaAccountId).toBe('0.0.123');
  });

  it('reads a valid Hedera account id from storage only', () => {
    const s = (v: string | null) => ({
      getItem: (k: string) => (k === HEDERA_ACCOUNT_KEY ? v : null),
    });
    expect(readHederaAccount(s('0.0.42'))).toBe('0.0.42');
    expect(readHederaAccount(s('nope'))).toBeUndefined();
    expect(readHederaAccount(s(null))).toBeUndefined();
    expect(readHederaAccount(undefined)).toBeUndefined();
  });

  it('flattens records: addresses in chain order, then texts', () => {
    const rows = recordRows({
      addresses: { arbitrum: OWNER, robinhood: OWNER, ethereum: OWNER },
      texts: { url: 'https://x/agent.json' },
    });
    expect(rows.map((r) => r.key)).toEqual(['ethereum', 'robinhood', 'arbitrum', 'url']);
    expect(rows[3]!.kind).toBe('text');
  });

  it('links to the ENS app and validates the factory env', () => {
    expect(ensAppLink('alice.phluxtrade.eth')).toBe('https://app.ens.domains/alice.phluxtrade.eth');
    expect(vaultFactory(undefined)).toBeNull();
    expect(vaultFactory('0x123')).toBeNull();
    expect(vaultFactory(OWNER)).toBe(OWNER);
  });

  it('explains API error codes', () => {
    expect(explainError(new AgentApiError(409, 'name_taken', ''))).toMatch(/taken/);
    expect(explainError(new AgentApiError(403, 'live_disabled', ''))).toMatch(/switched off/);
    expect(explainError(new Error('boom'))).toBe('boom');
  });
});

describe('agent API calls', () => {
  it('404 means available, 200 means taken', async () => {
    let url = '';
    const spy: typeof fetch = async (u) => {
      url = String(u);
      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    };
    await expect(checkAvailability('https://x.test', 'alice', { fetchImpl: spy })).resolves.toBe(
      'available',
    );
    expect(url).toBe('https://x.test/v1/agents/alice.phluxtrade.eth');
    await expect(
      checkAvailability('https://x.test', 'bob', { fetchImpl: json(200, { found: true }) }),
    ).resolves.toBe('taken');
    await expect(
      checkAvailability('https://x.test', 'bob', {
        fetchImpl: json(502, { error: 'ens_unavailable' }),
      }),
    ).rejects.toMatchObject({ code: 'ens_unavailable' });
  });

  it('posts the dry run and surfaces 409', async () => {
    let sent: unknown;
    const ok: typeof fetch = async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ name: 'alice.phluxtrade.eth', records: {} }));
    };
    const body = buildDryRunBody('alice', OWNER);
    await expect(previewAgent('https://x.test', body, ok)).resolves.toMatchObject({
      name: 'alice.phluxtrade.eth',
    });
    expect(sent).toEqual(body);
    await expect(
      previewAgent('https://x.test', body, json(409, { error: 'name_taken' })),
    ).rejects.toMatchObject({ status: 409, code: 'name_taken' });
  });
});
