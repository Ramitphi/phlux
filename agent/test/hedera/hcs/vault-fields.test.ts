import { describe, expect, it, vi } from 'vitest';
import { encodeMessage, hcsMessageSchema } from '../../../src/hedera/hcs/schema';
import { quotePipeline, type PipelineDeps } from '../../../src/pipeline';

const record = {
  v: 1 as const,
  agent: 'phlux.eth',
  ts: '2026-12-04T19:00:00.000Z',
  intent: 'buy $50 GOOGL',
  reference: { src: 'chainlink', px: 300, marketOpen: true },
  quotes: [],
  decision: 'wait' as const,
  reasoning: 'r',
  txHashes: [],
};
const VAULT = `0x${'ab'.repeat(20)}` as const;
const OWNER = `0x${'cd'.repeat(20)}` as const;

describe('decision owner/vault fields (WP-39)', () => {
  it('old messages without owner/vault still parse', () => {
    const m = hcsMessageSchema.parse({ ...record, kind: 'decision' });
    expect(m.kind === 'decision' && m.vault).toBeUndefined();
  });

  it('keeps owner and vault when present', () => {
    const { message } = encodeMessage({ ...record, owner: OWNER, vault: VAULT });
    expect(message).toMatchObject({ kind: 'decision', owner: OWNER, vault: VAULT });
  });

  it('rejects a malformed vault address', () => {
    expect(() => encodeMessage({ ...record, vault: '0x123' as `0x${string}` })).toThrow();
    expect(hcsMessageSchema.safeParse({ ...record, kind: 'decision', owner: 'bob' }).success).toBe(
      false,
    );
  });

  it('the pipeline tags the published decision with the request vault', async () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    const deps: PipelineDeps = {
      venues: async () => [
        {
          kind: 'uniswap',
          supports: (c) => c === 'base',
          quote: async (r) => ({
            venue: 'uniswap',
            chain: r.token.chain,
            token: r.token,
            side: r.side,
            amountIn: r.amountIn,
            amountOut: '1',
            avgPrice: 300,
            gasUsd: 0.01,
            quotedAt: new Date().toISOString(),
          }),
        },
      ],
      references: async () => [],
      hcs: { dryRun: false, publish },
      topicId: '0.0.7',
      cash: async () => ({ base: 1000 }),
    };
    await quotePipeline({ asset: 'googl', side: 'buy', notionalUsd: 50, vault: VAULT }, deps);
    await quotePipeline({ asset: 'googl', side: 'buy', notionalUsd: 50 }, deps);
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish.mock.calls[0]![1]).toMatchObject({ vault: VAULT });
    expect(publish.mock.calls[1]![1].vault).toBeUndefined();
  });
});
