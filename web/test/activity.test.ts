import type { DecisionRecord } from '@phlux/config';
import { describe, expect, it } from 'vitest';
import {
  chosenVenue,
  entryDate,
  fetchActivity,
  hashscanBase,
  sortEntries,
  txLink,
  type ActivityEntry,
} from '@/lib/activity';

const EVM_HASH = `0x${'ab'.repeat(32)}`;

const decision = (over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  v: 1,
  agent: 'alice.phluxtrade.eth',
  ts: '2026-12-04T10:00:00.000Z',
  intent: 'buy $50 of GOOGL',
  reference: { src: 'pyth', px: 100, marketOpen: true },
  quotes: [
    { chain: 'ethereum', venue: 'uniswap', px: 101, gasUsd: 3, effective: 104 },
    { chain: 'base', venue: 'aerodrome', px: 100.5, gasUsd: 0.1, effective: 100.6 },
    { chain: 'base', venue: 'uniswap', px: 100.4, gasUsd: 0.1, effective: 100.5 },
  ],
  decision: 'execute',
  chain: 'base',
  reasoning: 'cheapest',
  txHashes: [],
  ...over,
});

const entry = (sequenceNumber: number, consensusTimestamp = '1764842400.123456789'): ActivityEntry => ({
  sequenceNumber,
  consensusTimestamp,
  hashscanUrl: '',
  message: { ...decision(), kind: 'decision' },
});

describe('activity helpers', () => {
  it('derives HashScan per network from the registry', () => {
    expect(hashscanBase('mainnet')).toBe('https://hashscan.io/mainnet');
    expect(hashscanBase('testnet')).toBe('https://hashscan.io/testnet');
  });

  it('links Hedera tx ids to HashScan and 0x hashes to the chain explorer', () => {
    expect(txLink('0.0.1234@1764842400.123456789', 'testnet').url).toBe(
      'https://hashscan.io/testnet/transaction/0.0.1234-1764842400-123456789',
    );
    const evm = txLink(EVM_HASH, 'mainnet', 'base');
    expect(evm.url).toBe(`https://basescan.org/tx/${EVM_HASH}`);
    expect(evm.label).toBe(`${EVM_HASH.slice(0, 10)}…${EVM_HASH.slice(-6)}`);
    expect(txLink(EVM_HASH, 'mainnet', 'hedera').url).toBe(
      `https://hashscan.io/mainnet/transaction/${EVM_HASH}`,
    );
    expect(txLink(EVM_HASH, 'mainnet').url).toBeNull();
    expect(txLink('garbage', 'mainnet', 'base')).toEqual({ label: 'garbage', url: null });
  });

  it('picks the first-ranked quote on the chosen chain', () => {
    expect(chosenVenue(decision())).toBe('base · aerodrome');
    expect(chosenVenue(decision({ chain: undefined, decision: 'wait' }))).toBeNull();
    expect(chosenVenue(decision({ chain: 'hedera' }))).toBe('hedera');
  });

  it('sorts newest first and parses consensus timestamps', () => {
    expect(sortEntries([entry(1), entry(3), entry(2)]).map((e) => e.sequenceNumber)).toEqual([3, 2, 1]);
    expect(entryDate(entry(1)).toISOString()).toBe('2025-12-04T10:00:00.123Z');
    expect(entryDate(entry(1, 'not-a-number')).toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('fetches with a limit and surfaces errors', async () => {
    let url = '';
    const body = { network: 'testnet', topicId: null, topicUrl: null, entries: [] };
    const r = await fetchActivity('http://agent.test', 10, async (u) => {
      url = String(u);
      return new Response(JSON.stringify(body));
    });
    expect(url).toBe('http://agent.test/v1/ui/activity?limit=10');
    expect(r.topicId).toBeNull();
    await expect(fetchActivity('http://agent.test', 10, async () => new Response('no', { status: 404 }))).rejects.toThrow(
      'Activity API 404: no',
    );
  });
});

describe('decisionBadge', () => {
  it('marks only records with tx hashes as executed; an execute decision without txs is a quote', async () => {
    const { decisionBadge } = await import('../src/lib/activity');
    expect(decisionBadge({ decision: 'execute', txHashes: ['0xabc'] }).label).toBe('Executed');
    expect(decisionBadge({ decision: 'execute', txHashes: [] }).label).toBe('Quote · best route');
    expect(decisionBadge({ decision: 'wait', txHashes: [] }).label).toBe('wait');
  });
});
