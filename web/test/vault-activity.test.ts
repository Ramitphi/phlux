import type { DecisionRecord } from '@phlux/config';
import { describe, expect, it, vi } from 'vitest';
import type { ActivityEntry } from '@/lib/activity';
import {
  KIND_LABELS,
  fetchAccountVault,
  fetchVaultDecisions,
  fetchVaultEvents,
  filterTimeline,
  kindLabel,
  mergeTimeline,
  vaultMissing,
  type VaultEvent,
} from '@/lib/vault-activity';

const VAULT = `0x${'aa'.repeat(20)}`;
const ev = (kind: VaultEvent['kind'], ts: string, txHash = '0x1'): VaultEvent => ({
  chain: 'base',
  kind,
  ts,
  txHash,
  explorerUrl: `https://basescan.org/tx/${txHash}`,
  amounts: [],
  summary: kind,
});
const decision = (seq: number, iso: string): ActivityEntry => ({
  sequenceNumber: seq,
  consensusTimestamp: String(Date.parse(iso) / 1000),
  hashscanUrl: 'https://hashscan.io/testnet/transaction/x',
  message: {
    kind: 'decision',
    decision: 'execute',
    quotes: [],
    txHashes: [],
  } as unknown as DecisionRecord & {
    kind: 'decision';
  },
});
const ledger: ActivityEntry = {
  ...decision(9, '2026-12-05T12:00:00Z'),
  message: { kind: 'ledger' } as unknown as ActivityEntry['message'],
};
const json = (body: unknown, status = 200) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('mergeTimeline', () => {
  const items = mergeTimeline(
    [
      ev('deposit', '2026-12-05T08:00:00Z', '0xa'),
      ev('trade', '2026-12-05T10:00:00Z', '0xb'),
      ev('pause', '2026-12-05T11:00:00Z', '0xc'),
    ],
    [decision(1, '2026-12-05T10:00:00Z'), decision(2, '2026-12-05T09:00:00Z'), ledger],
  );

  it('interleaves moves and decisions newest first, drops ledger entries', () => {
    expect(items.map((i) => i.key)).toEqual([
      'm:base:0xc:pause',
      'm:base:0xb:trade',
      'd:1',
      'd:2',
      'm:base:0xa:deposit',
    ]);
  });

  it('puts the onchain move above the decision at the same instant', () => {
    expect(items[1]!.type).toBe('move');
    expect(items[2]!.type).toBe('decision');
  });

  it('filters: money moves exclude settings events; decisions only', () => {
    expect(filterTimeline(items, 'moves').map((i) => i.key)).toEqual([
      'm:base:0xb:trade',
      'm:base:0xa:deposit',
    ]);
    expect(filterTimeline(items, 'decisions').map((i) => i.key)).toEqual(['d:1', 'd:2']);
    expect(filterTimeline(items, 'all')).toHaveLength(5);
  });
});

describe('labels', () => {
  it('every kind has a label; accent is only a fill', () => {
    for (const { label, className } of Object.values(KIND_LABELS)) {
      expect(label).toBeTruthy();
      expect(className).not.toMatch(/text-accent(?!-ink)/);
    }
    expect(kindLabel('owner_trade').label).toBe('Your trade');
    expect(kindLabel('mystery').label).toBe('mystery');
  });

  it('vaultMissing only when every chain reports no vault', () => {
    expect(vaultMissing({ chains: [{ chain: 'base', status: 'no_vault' }] })).toBe(true);
    expect(
      vaultMissing({
        chains: [
          { chain: 'base', status: 'no_vault' },
          { chain: 'arbitrum', status: 'error' },
        ],
      }),
    ).toBe(false);
    expect(vaultMissing({ chains: [] })).toBe(false);
  });
});

describe('clients', () => {
  it('fetchAccountVault returns the vault, or null on 404 / bad data / network error', async () => {
    expect(await fetchAccountVault('https://a/', '0xo', json({ vault: VAULT }))).toBe(VAULT);
    expect(await fetchAccountVault('https://a', '0xo', json({}, 404))).toBeNull();
    expect(await fetchAccountVault('https://a', '0xo', json({ vault: null }))).toBeNull();
    expect(
      await fetchAccountVault('https://a', '0xo', vi.fn().mockRejectedValue(new Error('x'))),
    ).toBeNull();
  });

  it('builds the vault-events and activity URLs and surfaces API errors', async () => {
    const f = json({ vault: VAULT, chains: [], events: [] });
    await fetchVaultEvents('https://a/', VAULT, 20, f);
    expect(f).toHaveBeenCalledWith(`https://a/v1/ui/vault-events?vault=${VAULT}&limit=20`);
    const g = json({ entries: [] });
    await fetchVaultDecisions('https://a', VAULT, g);
    expect(g).toHaveBeenCalledWith(`https://a/v1/ui/activity?vault=${VAULT}&limit=100`);
    await expect(
      fetchVaultEvents('https://a', VAULT, 50, json({ error: 'x' }, 502)),
    ).rejects.toThrow(/502/);
    await expect(fetchVaultEvents(undefined, VAULT)).rejects.toThrow(/NEXT_PUBLIC_AGENT_API_URL/);
  });
});
