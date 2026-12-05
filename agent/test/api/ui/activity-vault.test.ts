import { describe, expect, it, vi } from 'vitest';
import { createUiApp, forVault } from '../../../src/api/ui';
import type { TopicEntry } from '../../../src/hedera/hcs/mirror';

const VAULT = `0x${'Ab'.repeat(20)}`;
const decision = (seq: number, vault?: string): TopicEntry => ({
  topicId: '0.0.99',
  sequenceNumber: seq,
  consensusTimestamp: `1700000000.00000000${seq}`,
  message: { kind: 'decision', vault } as unknown as TopicEntry['message'],
});
const ledger = (seq: number): TopicEntry => ({
  ...decision(seq),
  message: { kind: 'ledger' } as unknown as TopicEntry['message'],
});
const rows = [
  decision(1, VAULT),
  decision(2),
  ledger(3),
  decision(4, VAULT.toLowerCase()),
  decision(5, `0x${'1'.repeat(40)}`),
];

describe('GET /v1/ui/activity?vault', () => {
  it('forVault keeps only decisions for that vault, case-insensitively', () => {
    expect(
      forVault(rows, VAULT.toUpperCase().replace('0X', '0x')).map((e) => e.sequenceNumber),
    ).toEqual([1, 4]);
  });

  it('filters by vault and reads a full mirror page', async () => {
    const readTopic = vi.fn().mockResolvedValue(rows);
    const app = createUiApp({ llm: null, env: () => ({ HCS_TOPIC_ID: '0.0.99' }), readTopic });
    const res = await app.request(`/activity?vault=${VAULT}&limit=10`);
    const body = (await res.json()) as { entries: { sequenceNumber: number }[] };
    expect(body.entries.map((e) => e.sequenceNumber)).toEqual([4, 1]);
    expect(readTopic.mock.calls[0]![1]).toMatchObject({ limit: 100 });
  });

  it('without vault keeps the old behaviour', async () => {
    const readTopic = vi.fn().mockResolvedValue(rows);
    const app = createUiApp({ llm: null, env: () => ({ HCS_TOPIC_ID: '0.0.99' }), readTopic });
    const body = (await (await app.request('/activity?limit=3')).json()) as { entries: unknown[] };
    expect(body.entries).toHaveLength(3);
    expect(readTopic.mock.calls[0]![1]).toMatchObject({ limit: 3 });
  });

  it('rejects a malformed vault', async () => {
    const app = createUiApp({ llm: null, env: () => ({ HCS_TOPIC_ID: '0.0.99' }) });
    expect((await app.request('/activity?vault=0x12')).status).toBe(400);
  });
});
