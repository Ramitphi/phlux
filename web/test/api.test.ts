import { describe, expect, it } from 'vitest';
import { createApiClient } from '@/lib/api';
import { ensFor, isValidHandle } from '@/lib/ens';

const OWNER = '0x1111111111111111111111111111111111111111' as const;

describe('api client', () => {
  it('returns flagged mocks when no base URL is configured', async () => {
    const api = createApiClient({});
    const r = await api.createAgent({ handle: 'alice', owner: OWNER, dryRun: true });
    expect(r.demo).toBe(true);
    expect(r.data.ens).toBe('alice.phluxtrade.eth');
    expect(r.data.status).toBe('predicted');
    expect(r.data.vaultAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it('falls back to mocks when the API is unreachable', async () => {
    const api = createApiClient({
      baseUrl: 'http://agent.invalid',
      fetchImpl: () => Promise.reject(new TypeError('fetch failed')),
    });
    const r = await api.getQuote('GOOGL', 'buy', 50);
    expect(r.demo).toBe(true);
    expect(r.data.venues.map((v) => v.rank)).toEqual([1, 2, 3, 4]);
  });

  it('uses the live API response and surfaces 4xx errors', async () => {
    const live = createApiClient({
      baseUrl: 'http://agent.test/',
      fetchImpl: async (url) => {
        expect(String(url)).toBe('http://agent.test/v1/agents/alice.phluxtrade.eth/portfolio');
        return new Response(JSON.stringify({ ens: 'x', totalUsd: 1, holdings: [] }));
      },
    });
    expect(await live.getPortfolio('alice.phluxtrade.eth')).toEqual({
      data: { ens: 'x', totalUsd: 1, holdings: [] },
      demo: false,
    });

    const taken = createApiClient({
      baseUrl: 'http://agent.test',
      fetchImpl: async () => new Response('handle taken', { status: 409 }),
    });
    await expect(taken.createAgent({ handle: 'alice', owner: OWNER })).rejects.toThrow('409');
  });
});

describe('handles', () => {
  it('validates ENS labels', () => {
    expect(isValidHandle('alice')).toBe(true);
    expect(isValidHandle('a-1')).toBe(true);
    expect(isValidHandle('Al')).toBe(false);
    expect(isValidHandle('-bad')).toBe(false);
    expect(ensFor('bob')).toBe('bob.phluxtrade.eth');
  });
});
