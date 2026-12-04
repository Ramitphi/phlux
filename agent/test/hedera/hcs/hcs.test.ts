import { readFileSync } from 'node:fs';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { DecisionRecord } from '@phlux/config';
import {
  createHcsLogger,
  encodeMessage,
  hashscanMessageUrl,
  hashscanTopicUrl,
  parseMirrorPage,
  readTopic,
  toMessage,
  TRUNCATION_MARKER,
  type HcsTransport,
  type LedgerEntry,
} from '../../../src/hedera/hcs';

const silent = pino({ level: 'silent' });
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/mirror-testnet-0.0.7606207.json', import.meta.url), 'utf8'),
) as { messages: Record<string, unknown>[] };

const decision: DecisionRecord = {
  v: 1,
  agent: 'alice.phluxtrade.eth',
  ts: '2026-12-04T15:00:00.000Z',
  intent: 'buy $200 GOOGL',
  reference: { src: 'pyth', px: 289.73, marketOpen: false },
  quotes: [{ chain: 'base', venue: 'uniswap', px: 290.1, gasUsd: 0.02, effective: 290.13 }],
  decision: 'execute',
  chain: 'base',
  reasoning: 'Base is cheapest after gas.',
  txHashes: [],
};
const ledger: LedgerEntry = {
  v: 1,
  kind: 'ledger',
  ts: '2026-12-04T15:01:00.000Z',
  type: 'revenue',
  amount: '0.05',
  token: 'USDC',
  counterparty: '0.0.1234',
  ref: 'x402:req-1',
};

/** Mirror-shaped chunk(s) for `json`, split at `size` bytes. */
function mirrorChunks(json: string, seq: number, size = 1024) {
  const buf = Buffer.from(json);
  const total = Math.ceil(buf.length / size);
  return Array.from({ length: total }, (_, i) => ({
    chunk_info: {
      initial_transaction_id: { account_id: '0.0.42', nonce: 0, scheduled: false, transaction_valid_start: `17000000${seq}.0` },
      number: i + 1,
      total,
    },
    consensus_timestamp: `17000001${seq}.00000000${i}`,
    message: buf.subarray(i * size, (i + 1) * size).toString('base64'),
    payer_account_id: '0.0.42',
    sequence_number: seq + i,
    topic_id: '0.0.99',
  }));
}

describe('schema', () => {
  it('adds kind=decision to a bare DecisionRecord and accepts ledger entries', () => {
    expect(toMessage(decision)).toMatchObject({ kind: 'decision', agent: 'alice.phluxtrade.eth' });
    expect(toMessage(ledger)).toEqual(ledger);
  });

  it('rejects invalid messages', () => {
    expect(() => toMessage({ ...decision, v: 2 } as never)).toThrow();
    expect(() => toMessage({ ...decision, quotes: [{ ...decision.quotes[0]!, chain: 'mars' }] } as never)).toThrow();
    expect(() => toMessage({ ...ledger, amount: '-1' })).toThrow();
    expect(() => toMessage({ ...ledger, type: 'refund' } as never)).toThrow();
    expect(() => toMessage({ ...ledger, ts: 'yesterday' })).toThrow();
  });
});

describe('size handling', () => {
  it('leaves small messages untouched', () => {
    const r = encodeMessage(decision);
    expect(r.truncated).toBe(false);
    expect(JSON.parse(Buffer.from(r.bytes).toString())).toEqual({ ...decision, kind: 'decision' });
  });

  it('truncates long reasoning with a marker to fit maxBytes (multi-byte + escapes)', () => {
    const reasoning = 'é"\n'.repeat(3000);
    const r = encodeMessage({ ...decision, reasoning }, 2048);
    expect(r.truncated).toBe(true);
    expect(r.bytes.length).toBeLessThanOrEqual(2048);
    expect(r.bytes.length).toBeGreaterThan(1900);
    const out = JSON.parse(Buffer.from(r.bytes).toString()) as DecisionRecord;
    expect(out.reasoning.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(reasoning.startsWith(out.reasoning.slice(0, -TRUNCATION_MARKER.length))).toBe(true);
  });

  it('throws when a non-reasoning payload is too big', () => {
    expect(() => encodeMessage({ ...ledger, ref: 'x'.repeat(5000) })).toThrow(/over the 4096-byte cap/);
  });
});

describe('mirror parse', () => {
  it('skips third-party messages from a recorded testnet page', () => {
    expect(fixture.messages.length).toBe(2);
    expect(parseMirrorPage(fixture)).toEqual([]);
  });

  it('reassembles chunks (any order) and skips incomplete or garbage entries', () => {
    const big = JSON.stringify({ ...decision, kind: 'decision', reasoning: 'r'.repeat(1500) });
    const chunked = mirrorChunks(big, 10);
    expect(chunked).toHaveLength(2);
    const orphan = mirrorChunks(big, 20)[0]!; // first chunk only
    const page = {
      messages: [
        ...fixture.messages,
        ...mirrorChunks(JSON.stringify(ledger), 5),
        chunked[1],
        { garbage: true },
        chunked[0],
        orphan,
        ...mirrorChunks('not json', 30),
      ],
      links: { next: null },
    };
    const entries = parseMirrorPage(page);
    expect(entries.map((e) => e.message.kind)).toEqual(['ledger', 'decision']);
    expect(entries[1]).toMatchObject({ topicId: '0.0.99', sequenceNumber: 11, consensusTimestamp: '1700000110.000000001' });
    expect(entries[1]!.message).toMatchObject({ reasoning: 'r'.repeat(1500) });
  });

  it('readTopic calls the mirror endpoint and returns [] on 404', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: mirrorChunks(JSON.stringify(ledger), 1) })));
    const got = await readTopic('0.0.99', { limit: 500, order: 'asc', fetch: fetchMock as typeof fetch });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.99/messages?limit=100&order=asc',
      expect.anything(),
    );
    expect(got[0]?.message).toEqual(ledger);
    const nf = vi.fn(async () => new Response('{}', { status: 404 }));
    expect(await readTopic('0.0.1', { fetch: nf as typeof fetch })).toEqual([]);
    await expect(readTopic('nope')).rejects.toThrow(/invalid topic id/);
  });
});

describe('logger', () => {
  it('dryRun without a transport: validates, logs, returns fake receipts', async () => {
    const hcs = createHcsLogger({ log: silent });
    expect(hcs.dryRun).toBe(true);
    expect(await hcs.createTopic({ memo: 'phlux:alice' })).toBe('0.0.0');
    const a = await hcs.publish('0.0.0', decision);
    const b = await hcs.publish('0.0.0', ledger);
    expect(a).toMatchObject({ dryRun: true, sequenceNumber: 1, truncated: false });
    expect(b.sequenceNumber).toBe(2);
    expect(a.consensusTimestamp).toMatch(/^\d+\.\d{9}$/);
    await expect(hcs.publish('0.0.0', { ...ledger, amount: 'lots' })).rejects.toThrow();
  });

  it('submits through the transport with chunk cap and returns a HashScan link', async () => {
    const transport: HcsTransport = {
      createTopic: vi.fn(async () => '0.0.777'),
      submit: vi.fn(async () => ({ sequenceNumber: 3, consensusTimestamp: '1796396057.167289721' })),
    };
    const hcs = createHcsLogger({ transport, log: silent, network: 'testnet' });
    expect(await hcs.createTopic({ memo: 'm' })).toBe('0.0.777');
    const r = await hcs.publish('0.0.777', { ...decision, reasoning: 'x'.repeat(10_000) });
    expect(transport.submit).toHaveBeenCalledWith('0.0.777', expect.any(Uint8Array), 4);
    expect(r).toMatchObject({ dryRun: false, truncated: true, sequenceNumber: 3 });
    expect(r.url).toBe('https://hashscan.io/testnet/transaction/1796396057.167289721');
  });

  it('builds HashScan links', () => {
    expect(hashscanTopicUrl('mainnet', '0.0.5')).toBe('https://hashscan.io/mainnet/topic/0.0.5');
    expect(hashscanMessageUrl('testnet', '1.000000002')).toBe('https://hashscan.io/testnet/transaction/1.000000002');
  });
});
