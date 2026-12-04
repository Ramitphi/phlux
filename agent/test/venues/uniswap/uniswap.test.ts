import type { QuoteRequest } from '@phlux/config';
import { describe, expect, it, vi } from 'vitest';
import { createUniswapVenue, UniswapApiError } from '../../../src/venues/uniswap';
import { GOOGLC, quoteResponse, swapResponse } from './fixtures';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const r of responses) fetch.mockResolvedValueOnce(r);
  const venue = createUniswapVenue({ fetch, apiKey: 'proxy-injected' });
  const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1]!.body));
  return { fetch, venue, body };
}

const buy: QuoteRequest = {
  asset: 'GOOGL',
  token: GOOGLC,
  side: 'buy',
  notionalUsd: 1000,
  amountIn: '1000000000',
  slippageBps: 50,
};

describe('uniswap venue', () => {
  it('supports ethereum, base and robinhood only', () => {
    const { venue } = setup();
    expect(
      ['ethereum', 'base', 'robinhood', 'bnb', 'hedera'].map((c) => venue.supports(c as never)),
    ).toEqual([true, true, true, false, false]);
  });

  it('maps a /quote response to a Quote (per-share price, gas, raw)', async () => {
    const { venue, fetch } = setup(json(200, quoteResponse()));
    const q = await venue.quote(buy);
    expect(fetch.mock.calls[0]![0]).toBe('https://trade-api.gateway.uniswap.org/v1/quote');
    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get('x-api-key')).toBe('proxy-injected');
    expect(q).toMatchObject({
      venue: 'uniswap',
      chain: 'base',
      side: 'buy',
      amountIn: '1000000000',
      amountOut: '344567127',
    });
    // $1,000 / (3.44567127 tokens × 1.000377 shares per token)
    expect(q.avgPrice).toBeCloseTo(1000 / (3.44567127 * 1.000377), 6);
    expect(q.gasUsd).toBeCloseTo(0.0193897, 6);
    expect(q.raw).toBeDefined();
  });

  it('sends slippage as a JSON number, buy/sell legs and classic-only protocols', async () => {
    const { venue, body } = setup(json(200, quoteResponse()), json(200, quoteResponse()));
    await venue.quote(buy);
    await venue.quote({ ...buy, side: 'sell', amountIn: '100000000' });
    expect(body(0)).toMatchObject({
      type: 'EXACT_INPUT',
      tokenInChainId: 8453,
      tokenIn: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      tokenOut: GOOGLC.address,
      slippageTolerance: 0.5,
      protocols: ['V2', 'V3', 'V4'],
    });
    expect(typeof body(0).slippageTolerance).toBe('number');
    expect(body(1)).toMatchObject({
      tokenIn: GOOGLC.address,
      tokenOut: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    });
  });

  it('prefers token.sharesPerToken over data.ts', async () => {
    const { venue } = setup(json(200, quoteResponse()));
    const q = await venue.quote({
      ...buy,
      token: { ...GOOGLC, sharesPerToken: 2 },
    } as QuoteRequest);
    expect(q.avgPrice).toBeCloseTo(1000 / (3.44567127 * 2), 6);
  });

  it('sets priceImpactBps only for non-hooked classic routes', async () => {
    const { venue } = setup(
      json(200, quoteResponse()),
      json(200, quoteResponse({ hooks: '0xa1dfe862f1111f5e9d466fd4d7297d7d4fa76888' })),
    );
    expect((await venue.quote(buy)).priceImpactBps).toBe(151);
    expect((await venue.quote(buy)).priceImpactBps).toBeUndefined();
  });

  it('rejects UniswapX routing as unsupported', async () => {
    const { venue } = setup(json(200, quoteResponse({ routing: 'DUTCH_V2' })));
    await expect(venue.quote(buy)).rejects.toMatchObject({ kind: 'unsupported' });
  });

  it('maps no-route (404) and other 4xx to typed errors', async () => {
    const { venue } = setup(
      json(404, {
        errorCode: 'NoRouteFoundError',
        detail: 'No route with sufficient liquidity was found for this pair.',
      }),
      json(400, {
        errorCode: 'RequestValidationError',
        detail: '"slippageTolerance" must be a number',
      }),
      json(429, {}),
    );
    const noRoute = await venue.quote(buy).catch((e: unknown) => e);
    expect(noRoute).toBeInstanceOf(UniswapApiError);
    expect(noRoute).toMatchObject({ kind: 'no_route', status: 404, code: 'NoRouteFoundError' });
    await expect(venue.quote(buy)).rejects.toMatchObject({
      kind: 'bad_request',
      status: 400,
      code: 'RequestValidationError',
    });
    await expect(venue.quote(buy)).rejects.toMatchObject({ kind: 'rate_limited', status: 429 });
  });

  it('wraps network failures and rejects unsupported chains without calling the API', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error('ECONNRESET'));
    const venue = createUniswapVenue({ fetch });
    await expect(venue.quote(buy)).rejects.toMatchObject({ kind: 'network' });
    await expect(venue.quote({ ...buy, token: { ...GOOGLC, chain: 'hedera' } })).rejects.toMatchObject(
      { kind: 'unsupported' },
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('buildSwap posts the quote to /swap and returns a TxRequest', async () => {
    const vault = '0x1111111111111111111111111111111111111111';
    const { venue, fetch, body } = setup(
      json(200, quoteResponse({ swapper: vault })),
      json(200, swapResponse),
    );
    const tx = await venue.buildSwap!(await venue.quote(buy), vault);
    expect(fetch.mock.calls[1]![0]).toBe('https://trade-api.gateway.uniswap.org/v1/swap');
    expect(body(1).quote.swapper).toBe(vault);
    expect(body(1)).not.toHaveProperty('signature');
    expect(tx).toEqual({ chain: 'base', to: swapResponse.swap.to, data: '0x3593564c', value: '0' });
  });

  it('buildSwap re-quotes with the recipient as swapper when they differ', async () => {
    const vault = '0x1111111111111111111111111111111111111111';
    const { venue, fetch, body } = setup(
      json(200, quoteResponse()),
      json(200, quoteResponse({ swapper: vault })),
      json(200, swapResponse),
    );
    await venue.buildSwap!(await venue.quote(buy), vault);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(body(1)).toMatchObject({ swapper: vault, slippageTolerance: 0.5, amount: '1000000000' });
    expect(body(2).quote.swapper).toBe(vault);
  });
});
