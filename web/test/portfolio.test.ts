import { describe, expect, it } from 'vitest';
import {
  fetchPortfolio,
  formatAmount,
  formatUsd,
  groupByChain,
  isHederaAccountId,
  portfolioPath,
  type UiHolding,
} from '@/lib/portfolio';

const h = (chain: string, symbol: string, valueUsd: number | null): UiHolding => ({
  chain,
  symbol,
  kind: 'cash',
  amount: '1',
  valueUsd,
  token: `${chain}-${symbol}`,
  explorerUrl: 'https://example.test',
});

describe('portfolio helpers', () => {
  it('validates Hedera account ids', () => {
    expect(isHederaAccountId('0.0.12345')).toBe(true);
    expect(isHederaAccountId('0.0.')).toBe(false);
    expect(isHederaAccountId('0x12')).toBe(false);
  });

  it('builds the query path from whichever ids are present', () => {
    expect(portfolioPath({})).toBeNull();
    expect(portfolioPath({ hedera: '0.0.' })).toBeNull();
    expect(portfolioPath({ evm: '0xabc' })).toBe('/v1/ui/portfolio?evm=0xabc');
    expect(portfolioPath({ evm: '0xabc', hedera: '0.0.7' })).toBe(
      '/v1/ui/portfolio?evm=0xabc&hedera=0.0.7',
    );
  });

  it('groups by chain with priced subtotals and error-only chains', () => {
    const groups = groupByChain({
      holdings: [h('base', 'USDC', 10), h('hedera', 'HBAR', null), h('base', 'GOOGL', 5.5)],
      errors: [{ chain: 'robinhood', error: 'rpc down' }],
    });
    expect(groups.map((g) => [g.chain, g.holdings.length, g.subtotalUsd])).toEqual([
      ['base', 2, 15.5],
      ['hedera', 1, null],
      ['robinhood', 0, null],
    ]);
  });

  it('formats unpriced values as a dash and trims amounts without rounding', () => {
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatAmount('1.23456789')).toBe('1.234567');
    expect(formatAmount('5.000')).toBe('5');
  });

  it('fetches from the API and surfaces errors', async () => {
    let url = '';
    const ok = await fetchPortfolio('http://agent.test/', { evm: '0xabc' }, async (u) => {
      url = String(u);
      return new Response(JSON.stringify({ totalUsd: 1, holdings: [], errors: [], pricedAt: '' }));
    });
    expect(url).toBe('http://agent.test/v1/ui/portfolio?evm=0xabc');
    expect(ok.totalUsd).toBe(1);
    await expect(
      fetchPortfolio('http://agent.test', { evm: '0xabc' }, async () => new Response('boom', { status: 502 })),
    ).rejects.toThrow('Portfolio API 502: boom');
    await expect(fetchPortfolio(undefined, { evm: '0xabc' })).rejects.toThrow('not set');
  });
});
