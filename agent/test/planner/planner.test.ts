import { describe, expect, it, vi } from 'vitest';
import type { ChainKey } from '@phlux/config';
import {
  ask,
  explain,
  fallbackParse,
  parseIntent,
  ungroundedNumbers,
  UnknownAssetError,
  type Llm,
  type OpenAILike,
} from '../../src/planner';
import type { PipelineDeps, PipelineResponse } from '../../src/pipeline';

/** Mock OpenAI client: parse() returns `parsed`, create() returns `text` (or they throw). */
function mockLlm(parsed: unknown, text = ''): Llm & { calls: { parse: number; create: number } } {
  const calls = { parse: 0, create: 0 };
  const client: OpenAILike = {
    responses: {
      parse: async () => {
        calls.parse++;
        if (parsed instanceof Error) throw parsed;
        return { output_parsed: parsed };
      },
      create: async () => {
        calls.create++;
        return { output_text: text };
      },
    },
  };
  return { client, model: 'gpt-test', timeoutMs: 50, calls };
}

const result: PipelineResponse = {
  source: 'live',
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 50,
  reference: { price: 301.12, source: 'chainlink', marketOpen: true },
  ranked: [
    {
      rank: 1,
      venue: 'uniswap',
      chain: 'base',
      issuer: 'ondo',
      token: 'GOOGLon',
      avgPrice: 301.5,
      gasUsd: 0.02,
      rebalanceCostUsd: 0,
      effectivePrice: 301.54,
      reasons: ['uniswap base: 301.54'],
    },
    {
      rank: 2,
      venue: 'sodax',
      chain: 'hedera',
      issuer: 'sodax',
      token: 'GOOGL',
      avgPrice: 302.1,
      gasUsd: 0.01,
      rebalanceCostUsd: 0.4,
      effectivePrice: 302.9,
      reasons: [],
    },
  ],
  decision: 'execute',
  reasons: ['uniswap base wins: effective 301.54 (all-in, after fees)', 'decision: execute'],
  errors: [],
  hcs: { status: 'skipped' },
  quotedAt: '2026-12-04T00:00:00.000Z',
};

describe('fallbackParse', () => {
  it.each([
    ['buy $50 of google', { action: 'buy', asset: 'GOOGL', side: 'buy', notionalUsd: 50 }],
    [
      'Sell $1,250.5 NVDA asap',
      { action: 'sell', asset: 'NVDA', side: 'sell', notionalUsd: 1250.5, urgency: 'high' },
    ],
    ['quote 25 usd of tesla', { action: 'quote', asset: 'TSLA', side: 'buy', notionalUsd: 25 }],
    ['how much is apple?', { action: 'quote', asset: 'AAPL', notionalUsd: 100 }],
    [
      'purchase alphabet $10, no rush',
      { action: 'buy', asset: 'GOOGL', notionalUsd: 10, urgency: 'low' },
    ],
    ['status', { action: 'status', asset: null }],
  ])('%s', (text, want) => {
    expect(fallbackParse(text)).toMatchObject(want);
  });

  it('unknown asset is a clear error', () => {
    expect(() => fallbackParse('buy $50 of dogecoin')).toThrow(UnknownAssetError);
    expect(() => fallbackParse('buy $50 of dogecoin')).toThrow(/supported: .*GOOGL/);
  });
});

describe('parseIntent', () => {
  it('uses OpenAI structured output and resolves company names to tickers', async () => {
    const llm = mockLlm({
      action: 'buy',
      asset: 'Google',
      side: 'buy',
      notionalUsd: 50,
      urgency: null,
    });
    const { intent, llmUsed } = await parseIntent('grab fifty bucks of the search giant', { llm });
    expect(llmUsed).toBe(true);
    expect(intent).toEqual({ action: 'buy', asset: 'GOOGL', side: 'buy', notionalUsd: 50 });
  });

  it('unknown asset from the LLM throws, without falling back', async () => {
    const llm = mockLlm({
      action: 'buy',
      asset: 'Dogecoin',
      side: 'buy',
      notionalUsd: 5,
      urgency: null,
    });
    await expect(parseIntent('buy $5 of doge', { llm })).rejects.toBeInstanceOf(UnknownAssetError);
  });

  it('falls back to the regex parser when the call fails', async () => {
    const llm = mockLlm(new Error('timeout'));
    const out = await parseIntent('buy $50 of google', { llm });
    expect(out).toEqual({
      intent: { action: 'buy', asset: 'GOOGL', side: 'buy', notionalUsd: 50 },
      llmUsed: false,
    });
  });

  it('no key (llm: null) -> fallback path, no client calls', async () => {
    const out = await parseIntent('buy $50 of google', { llm: null });
    expect(out.llmUsed).toBe(false);
    expect(out.intent.asset).toBe('GOOGL');
  });
});

describe('explain', () => {
  it('keeps a grounded LLM explanation', async () => {
    const text =
      'Uniswap on Base wins at an all-in $301.54 versus $302.90 on Hedera, which pays a $0.40 rebalance. The reference is $301.12, so policy says execute.';
    const out = await explain(result, { llm: mockLlm(null, text) });
    expect(out).toEqual({ text, llmUsed: true });
  });

  it('rejects invented numbers and uses the pipeline reasoning', async () => {
    const out = await explain(result, { llm: mockLlm(null, 'Uniswap wins at $299.99.') });
    expect(out.llmUsed).toBe(false);
    expect(out.text).toMatchInlineSnapshot(
      `"uniswap base wins: effective 301.54 (all-in, after fees); decision: execute"`,
    );
  });

  it('ungroundedNumbers flags only numbers absent from the facts', () => {
    expect(
      ungroundedNumbers('at 301.5 vs 302.9, gas 0.02, top 2', { a: [301.54, 302.9, 0.02] }),
    ).toEqual([]);
    expect(ungroundedNumbers('saves $12.75', { a: 301.54 })).toEqual([12.75]);
  });

  it('no LLM -> deterministic text', async () => {
    expect((await explain(result, { llm: null })).text).toBe(result.reasons.join('; '));
  });
});

describe('ask', () => {
  const pipeline: PipelineDeps = {
    venues: async () => [
      {
        kind: 'uniswap',
        supports: (c: ChainKey) => c === 'base',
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
  };

  it('parse -> pipeline -> explain, fully offline without a key', async () => {
    const out = await ask('buy $50 of google', { llm: null, pipeline });
    expect(out.intent).toMatchObject({ asset: 'GOOGL', notionalUsd: 50 });
    expect(out.result).toMatchObject({ source: 'live', asset: 'GOOGL', notionalUsd: 50 });
    expect(out.explanation).toBe(out.result!.reasons.join('; '));
    expect(out.llm).toEqual({ model: null, used: false, intent: false, explain: false });
  });

  it('unknown asset never builds pipeline deps', async () => {
    const factory = vi.fn(() => pipeline);
    await expect(ask('buy $50 of dogecoin', { llm: null, pipeline: factory })).rejects.toThrow(
      UnknownAssetError,
    );
    expect(factory).not.toHaveBeenCalled();
  });
});
