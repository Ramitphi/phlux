import { describe, expect, it } from 'vitest';
import {
  createInvestClient,
  errorMessage,
  formatBps,
  formatUsd,
  hederaRow,
  isHederaAccountId,
  marketLabel,
  pickWinner,
  quickPicks,
  type RankedRow,
} from '@/lib/invest';

const row = (o: Partial<RankedRow>): RankedRow => ({
  rank: 1,
  venue: 'uniswap',
  chain: 'ethereum',
  issuer: 'ondo',
  token: '0xabc',
  avgPrice: 100,
  gasUsd: 1,
  rebalanceCostUsd: 0,
  effectivePrice: 101,
  reasons: [],
  ...o,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

describe('invest helpers', () => {
  it('picks the best-ranked row with an effective price', () => {
    const rows = [
      row({ rank: 2, venue: 'sodax', chain: 'hedera' }),
      row({ rank: 1, effectivePrice: null }),
      row({ rank: 3, venue: 'aerodrome', chain: 'base' }),
    ];
    expect(pickWinner(rows)?.rank).toBe(2);
    expect(pickWinner([row({ effectivePrice: null })])).toBeNull();
  });

  it('finds the SODAX/Hedera row', () => {
    expect(hederaRow([row({}), row({ rank: 2, venue: 'sodax', chain: 'hedera' })])?.rank).toBe(2);
    expect(hederaRow([row({})])).toBeNull();
  });

  it('formats money, bps and market state', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd(null)).toBe('—');
    expect(formatBps(12.34)).toBe('+12.3 bps');
    expect(formatBps(-5)).toBe('-5.0 bps');
    expect(formatBps(undefined)).toBe('—');
    expect(marketLabel(true)).toBe('market open');
    expect(marketLabel(false)).toBe('market closed');
    expect(marketLabel(null)).toBe('market hours unknown');
  });

  it('validates Hedera account ids', () => {
    expect(isHederaAccountId('0.0.12345')).toBe(true);
    expect(isHederaAccountId(' 0.0.1 ')).toBe(true);
    expect(isHederaAccountId('0x1234')).toBe(false);
    expect(isHederaAccountId('0.0.')).toBe(false);
  });

  it('builds quick picks from the asset registry', () => {
    expect(quickPicks()).toContain('buy $50 of GOOGL');
  });

  it('maps API errors to actionable copy', () => {
    expect(errorMessage(400, { error: 'token_not_associated', tokenId: '0.0.777' })).toMatch(
      /associate token 0\.0\.777 in HashPack first/i,
    );
    expect(errorMessage(400, { error: 'notional_too_large', maxUsd: 100 })).toMatch(/\$100/);
    expect(errorMessage(402, {})).toMatch(/x402/);
    expect(errorMessage(429, {})).toMatch(/rate limited/i);
    expect(
      errorMessage(422, { error: 'policy_refused', decision: 'reject', reasons: ['too far'] }),
    ).toMatch(/reject.*too far/);
    expect(errorMessage(503, { error: 'no_quote' })).toMatch(/SODAX quote/);
    expect(errorMessage(500, {})).toBe('Agent API error (500).');
  });
});

describe('invest client', () => {
  it('posts to /v1/ui/ask', async () => {
    let seen: { url: string; body: string } | undefined;
    const c = createInvestClient({
      baseUrl: 'https://agent.test/',
      fetchImpl: async (url, init) => {
        seen = { url: String(url), body: String(init?.body) };
        return json({ intent: {}, result: null, explanation: 'x', llm: {} });
      },
    });
    expect((await c.ask('buy $50 of GOOGL')).explanation).toBe('x');
    expect(seen).toEqual({
      url: 'https://agent.test/v1/ui/ask',
      body: '{"text":"buy $50 of GOOGL"}',
    });
  });

  it('reads dry-run charge headers from /v1/orders', async () => {
    const c = createInvestClient({
      baseUrl: 'https://agent.test',
      fetchImpl: async () =>
        json({ status: 'dry-run', dryRun: true }, 200, {
          'x-phlux-would-charge-usd': '50.25',
          'x-phlux-fee-usd': '0.25',
        }),
    });
    const r = await c.order('GOOGL', 50, '0.0.1');
    expect(r).toMatchObject({ wouldChargeUsd: 50.25, feeUsd: 0.25, result: { status: 'dry-run' } });
  });

  it('surfaces API errors and unreachable hosts (no silent mocks)', async () => {
    const bad = createInvestClient({
      baseUrl: 'https://agent.test',
      fetchImpl: async () => json({ error: 'token_not_associated', tokenId: '0.0.9' }, 400),
    });
    await expect(bad.order('GOOGL', 50, '0.0.1')).rejects.toMatchObject({
      status: 400,
      message: /0\.0\.9/,
    });
    const down = createInvestClient({
      baseUrl: 'https://agent.test',
      fetchImpl: () => Promise.reject(new TypeError('fetch failed')),
    });
    await expect(down.ask('x')).rejects.toThrow(/unreachable/);
    await expect(createInvestClient({}).ask('x')).rejects.toThrow(/not configured/);
  });
});
