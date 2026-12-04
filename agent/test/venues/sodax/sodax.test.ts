import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuoteRequest } from '@phlux/config';
import {
  BelowMinimumError,
  checkAssociation,
  executeIntent,
  quoteSodax,
  venue,
} from '../../../src/venues/sodax';
import { GOOGL_HEDERA, HBAR, USDC } from '../../../src/venues/sodax/data';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const req = (notionalUsd: number, side: 'buy' | 'sell' = 'buy'): QuoteRequest => ({
  asset: 'GOOGL',
  token: GOOGL_HEDERA,
  side,
  notionalUsd,
  amountIn: '3451469',
  slippageBps: 50,
});
/** Route fetch by URL substring. Values from spikes/wp-05-hedera/out/quotes-googl.json. */
function mockFetch(routes: Record<string, () => Response>) {
  const fn = vi.fn<typeof fetch>(async (url) => {
    const hit = Object.entries(routes).find(([k]) => String(url).includes(k));
    if (!hit) throw new Error(`unmocked ${url}`);
    return hit[1]();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

describe('sodax venue', () => {
  it('supports only hedera', () => {
    expect(venue.kind).toBe('sodax');
    expect(venue.supports('hedera')).toBe(true);
    expect(venue.supports('base')).toBe(false);
  });

  it('USDC buy: fixed cost moves to gasUsd, avgPrice is USD/share', async () => {
    const f = mockFetch({ '/swaps/quote': () => json({ quotedAmount: '3270031' }) });
    const q = await quoteSodax(req(10), { input: 'USDC' });
    const body = JSON.parse(f.mock.calls[0]![1]!.body as string);
    expect(body).toMatchObject({
      tokenSrc: USDC.address,
      tokenDst: '0x0000000000000000000000000000000000a605ce',
      amount: '10000000',
    });
    expect(q.gasUsd).toBe(0.53);
    expect(q.avgPrice).toBeCloseTo((10 - 0.53) / 0.03270031, 6);
    // ranking's q × (1 + gas/S) recovers the all-in price notional / shares (within the bps residual)
    expect(q.avgPrice * (1 + q.gasUsd / 10)).toBeCloseTo(10 / 0.03270031, -1);
    expect(q).toMatchObject({
      venue: 'sodax',
      chain: 'hedera',
      amountIn: '10000000',
      amountOut: '3270031',
    });
  });

  it('small buy defaults to HBAR input with no fixed cost', async () => {
    const f = mockFetch({
      '/intent/oracle': () => json([{ chainId: '18501', address: HBAR.address, priceUsd: 0.05 }]),
      '/swaps/quote': () => json({ quotedAmount: '3437150' }),
    });
    const q = await quoteSodax(req(10));
    const body = JSON.parse(f.mock.calls[1]![1]!.body as string);
    expect(body).toMatchObject({ tokenSrc: HBAR.address, amount: String(200 * 1e8) });
    expect(q.gasUsd).toBe(0);
    expect(q.avgPrice).toBeCloseTo(10 / 0.0343715, 6);
  });

  it('sell maps USDC out to USD/share', async () => {
    mockFetch({ '/swaps/quote': () => json({ quotedAmount: '9950733' }) });
    const q = await quoteSodax(req(10, 'sell'));
    expect(q.avgPrice).toBeCloseTo(9.950733 / 0.03451469, 6);
    expect(q.gasUsd).toBe(0);
  });

  it('rejects below the $2 minimum locally and maps API code -23', async () => {
    const f = mockFetch({
      '/swaps/quote': () => json({ message: 'Input amount too low', code: -23 }, 422),
    });
    await expect(quoteSodax(req(1))).rejects.toBeInstanceOf(BelowMinimumError);
    expect(f).not.toHaveBeenCalled();
    await expect(quoteSodax(req(2), { input: 'USDC' })).rejects.toBeInstanceOf(BelowMinimumError);
  });
});

describe('checkAssociation', () => {
  const rel = (extra: object) =>
    json({
      tokens: [{ token_id: '0.0.10880462', balance: 5, automatic_association: false, ...extra }],
    });
  it.each([
    [rel({}), { ready: true, balance: '5' }],
    [rel({ automatic_association: true }), { ready: false, reason: 'auto_association_only' }],
    [rel({ freeze_status: 'FROZEN' }), { ready: false, reason: 'frozen' }],
    [json({ tokens: [] }), { ready: false, reason: 'not_associated' }],
    [json({ _status: { messages: [] } }, 404), { ready: false, reason: 'account_missing' }],
  ])('maps mirror JSON %#', async (res, expected) => {
    const f = mockFetch({ '/api/v1/accounts/0.0.1234/tokens': () => res });
    expect(await checkAssociation('0.0.1234', '0.0.10880462')).toEqual(expected);
    expect(String(f.mock.calls[0]![0])).toContain('token.id=0.0.10880462');
  });
});

describe('executeIntent', () => {
  const signer = {
    getWalletAddress: async () => '0x00000000000000000000000000000000000004d2',
  } as never;
  it('dryRun (default) builds params and submits nothing', async () => {
    mockFetch({
      '/swaps/quote': () => json({ quotedAmount: '3270031' }),
      '/tokens?token.id': () =>
        json({ tokens: [{ token_id: '0.0.10880462', balance: 0, automatic_association: false }] }),
      '/api/v1/accounts/0.0.1234': () =>
        json({ evm_address: '0xabc0000000000000000000000000000000000001' }),
    });
    const swaps = {
      getSwapDeadline: vi.fn(),
      isAllowanceValid: vi.fn(),
      approve: vi.fn(),
      swap: vi.fn(),
    };
    const quote = await quoteSodax(req(10), { input: 'USDC' });
    const res = await executeIntent({
      quote,
      hederaSigner: signer,
      recipientAccountId: '0.0.1234',
      sodax: { swaps } as never,
    });
    expect(res.dryRun).toBe(true);
    expect(res.params).toMatchObject({
      inputAmount: 10_000_000n,
      minOutputAmount: 3253680n,
      dstAddress: '0xabc0000000000000000000000000000000000001',
    });
    for (const fn of Object.values(swaps)) expect(fn).not.toHaveBeenCalled();
  });

  it('refuses a recipient that is not explicitly associated', async () => {
    mockFetch({ '/tokens?token.id': () => json({ tokens: [] }) });
    const quote = { venue: 'sodax', raw: { outputTokenId: '0.0.10880462' } } as never;
    await expect(
      executeIntent({ quote, hederaSigner: signer, recipientAccountId: '0.0.1234' }),
    ).rejects.toThrow(/not_associated/);
  });
});
