import { describe, expect, it, vi } from 'vitest';
import { getChain, tokensFor, type ChainKey } from '@phlux/config';
import { createPortfolioApp, route } from '../../src/api/portfolio';
import { readPortfolio, type PortfolioDeps } from '../../src/portfolio';
import type { EvmReader } from '../../src/portfolio/evm';
import type { ReferenceSource } from '../../src/types.local';

const EVM = '0x02f9be9D8844aFe421fE622025956340963E7a22';
const HEDERA = '0.0.10977024';
const baseGoogl = tokensFor('GOOGL', 'base')[0]!;
const hederaNvda = tokensFor('NVDA', 'hedera')[0]!;

/** Base: 2 USDC + 0.5 GOOGLc + 0.01 ETH; Arbitrum: one failing token call; Robinhood: RPC down. */
const evmReader = (chain: ChainKey): EvmReader => ({
  getBalance: async () => {
    if (chain === 'robinhood') throw new Error('rpc down');
    return chain === 'base' ? 10n ** 16n : 0n;
  },
  multicall: async ({ contracts }) =>
    contracts.map((c) => {
      if (chain === 'arbitrum') return { status: 'failure' as const, error: new Error('revert') };
      if (c.address === getChain('base').cash!.address)
        return { status: 'success' as const, result: 2_000_000n };
      if (c.address === baseGoogl.address)
        return { status: 'success' as const, result: 50_000_000n };
      return { status: 'success' as const, result: 0n };
    }),
});

const ref: ReferenceSource = {
  id: 'mock',
  available: () => true,
  price: vi.fn(async (asset: string) =>
    asset === 'GOOGL' || asset === 'NVDA'
      ? {
          asset,
          price: asset === 'GOOGL' ? 300 : 100,
          source: 'mock',
          updatedAt: '',
          marketOpen: true,
        }
      : null,
  ),
};

const mirror = vi.fn(async (url: string | URL | Request) => {
  const u = String(url);
  const json = u.endsWith('/tokens?limit=100')
    ? {
        tokens: [
          { token_id: hederaNvda.address, balance: 200_000_000, decimals: 8 },
          { token_id: '0.0.999', balance: 5, decimals: 1 },
          { token_id: '0.0.456858', balance: 0, decimals: 6 },
        ],
      }
    : { balance: { balance: 1_000_000_000 } };
  return new Response(JSON.stringify(json), { status: 200 });
}) as unknown as typeof fetch;

const deps: PortfolioDeps = {
  evmReader,
  references: async () => [ref],
  fetch: mirror,
  env: { X402_HBAR_USD: '0.05' },
  now: () => new Date('2026-12-04T00:00:00Z'),
};

describe('readPortfolio', () => {
  it('reads EVM + Hedera, prices each holding and isolates chain failures', async () => {
    const p = await readPortfolio({ evm: EVM, hedera: HEDERA }, deps);
    const by = (chain: string, symbol: string) =>
      p.holdings.find((h) => h.chain === chain && h.symbol === symbol);
    expect(by('base', 'USDC')).toMatchObject({ kind: 'cash', amount: '2', valueUsd: 2 });
    expect(by('base', 'GOOGLc')).toMatchObject({ kind: 'stock', amount: '0.5', valueUsd: 150 });
    expect(by('base', 'ETH')).toMatchObject({ kind: 'native', amount: '0.01', valueUsd: null });
    expect(by('hedera', 'HBAR')).toMatchObject({ kind: 'native', amount: '10', valueUsd: 0.5 });
    expect(by('hedera', 'NVDA')).toMatchObject({
      kind: 'stock',
      amount: '2',
      valueUsd: 200,
      token: hederaNvda.address,
    });
    expect(by('hedera', '0.0.999')).toMatchObject({ kind: 'other', amount: '0.5', valueUsd: null });
    expect(p.holdings.some((h) => h.symbol === 'USDC' && h.chain === 'hedera')).toBe(false); // zero dropped
    expect(p.holdings.every((h) => h.chain !== 'arbitrum')).toBe(true); // failed calls skipped
    expect(p.errors).toEqual([{ chain: 'robinhood', error: 'rpc down' }]);
    expect(p.totalUsd).toBeCloseTo(352.5);
    expect(p.pricedAt).toBe('2026-12-04T00:00:00.000Z');
    expect(by('hedera', 'HBAR')!.explorerUrl).toBe(`https://hashscan.io/mainnet/account/${HEDERA}`);
  });

  it('scans the vault chains (Arbitrum USDC + ETH included), not quote-only Ethereum', async () => {
    const seen: ChainKey[] = [];
    const arbUsdc = getChain('arbitrum').cash!.address;
    const p = await readPortfolio(
      { evm: EVM },
      {
        ...deps,
        evmReader: (chain) => {
          seen.push(chain);
          return {
            getBalance: async () => (chain === 'arbitrum' ? 2n * 10n ** 16n : 0n),
            multicall: async ({ contracts }) =>
              contracts.map((c) => ({
                status: 'success' as const,
                result: chain === 'arbitrum' && c.address === arbUsdc ? 7_000_000n : 0n,
              })),
          };
        },
      },
    );
    expect(seen.sort()).toEqual(['arbitrum', 'base', 'robinhood']);
    const arb = p.holdings.filter((h) => h.chain === 'arbitrum');
    expect(arb).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ symbol: 'USDC', kind: 'cash', amount: '7', valueUsd: 7 }),
        expect.objectContaining({ symbol: 'ETH', kind: 'native', amount: '0.02' }),
      ]),
    );
    expect(arb.find((h) => h.symbol === 'USDC')!.explorerUrl).toMatch(/^https:\/\/arbiscan\.io\//);
  });

  it('caches each price per request', async () => {
    vi.mocked(ref.price).mockClear();
    await readPortfolio({ evm: EVM, hedera: HEDERA }, deps);
    const googl = vi.mocked(ref.price).mock.calls.filter(([a]) => a === 'GOOGL');
    expect(googl).toHaveLength(1);
  });

  it('turns a price failure into valueUsd:null and a slow chain into an error', async () => {
    const p = await readPortfolio(
      { evm: EVM },
      {
        ...deps,
        timeoutMs: 20,
        references: async () => [
          {
            ...ref,
            price: async () => {
              throw new Error('boom');
            },
          },
        ],
        evmReader: (c) =>
          c === 'arbitrum'
            ? { ...evmReader(c), getBalance: () => new Promise(() => {}) }
            : evmReader(c),
      },
    );
    expect(p.holdings.find((h) => h.symbol === 'GOOGLc')?.valueUsd).toBeNull();
    expect(p.errors.map((e) => e.chain).sort()).toEqual(['arbitrum', 'robinhood']);
    expect(p.errors.find((e) => e.chain === 'arbitrum')?.error).toMatch(/timed out/);
  });

  it('uses the default HBAR price and the testnet mirror when configured', async () => {
    const p = await readPortfolio(
      { hedera: HEDERA },
      { ...deps, env: { HEDERA_NETWORK: 'testnet' } },
    );
    expect(vi.mocked(mirror).mock.calls.at(-1)![0]).toMatch(/^https:\/\/testnet\.mirrornode/);
    expect(p.holdings.find((h) => h.symbol === 'HBAR')?.valueUsd).toBeCloseTo(0.48);
  });
});

describe('GET /v1/ui/portfolio', () => {
  const app = (o = {}) => createPortfolioApp({ deps: () => deps, ...o });

  it('is discovered at /v1/ui/portfolio', () => expect(route.basePath).toBe('/v1/ui/portfolio'));

  it('returns the portfolio', async () => {
    const res = await app().request(`/?evm=${EVM}&hedera=${HEDERA}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      totalUsd: expect.any(Number),
      errors: [{ chain: 'robinhood' }],
    });
  });

  it.each(['/', '/?evm=0x123', '/?hedera=0.0', `/?evm=${EVM}&hedera=abc`])(
    'rejects %s',
    async (q) => {
      expect((await app().request(q)).status).toBe(400);
    },
  );

  it('404s when UI_ENABLED=false', async () => {
    expect((await app({ enabled: () => false }).request(`/?hedera=${HEDERA}`)).status).toBe(404);
  });

  it('rate-limits per IP', async () => {
    const a = app({ limit: 1 });
    const h = { headers: { 'x-forwarded-for': '1.2.3.4' } };
    expect((await a.request(`/?hedera=${HEDERA}`, h)).status).toBe(200);
    expect((await a.request(`/?hedera=${HEDERA}`, h)).status).toBe(429);
  });
});
