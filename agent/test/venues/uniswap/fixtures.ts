// Trimmed from live Trading API responses captured 2026-12-04 (Base GOOGLc, $1,000 buy).
import type { UniswapToken } from '../../../src/venues/uniswap/types';

export const GOOGLC: UniswapToken = {
  chain: 'base',
  address: '0xb2000000000000000000002D0BA3164cc74f58B7',
  decimals: 8,
  symbol: 'GOOGLc',
  asset: 'GOOGL',
  issuer: 'coinbase',
  source: 'https://docs.base.org/specifications/b20/tokenized-stocks-on-base',
};

export const pool = (hooks?: string) => ({ type: 'v4-pool', ...(hooks ? { hooks } : {}) });

export const quoteResponse = (
  over: { routing?: string; hooks?: string; swapper?: string } = {},
) => ({
  requestId: 'req-1',
  routing: over.routing ?? 'CLASSIC',
  quote: {
    chainId: 8453,
    swapper: over.swapper ?? '0x000000000000000000000000000000000000dEaD',
    input: { amount: '1000000000', token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
    output: {
      amount: '344567127',
      token: GOOGLC.address,
      recipient: '0x000000000000000000000000000000000000dEaD',
      minimumAmount: '342844291',
    },
    slippage: 0.5,
    priceImpact: -1.51,
    gasFeeUSD: '0.019389712165073134',
    route: [[pool(over.hooks)]],
  },
});

export const swapResponse = {
  requestId: 'req-2',
  swap: {
    to: '0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40',
    from: '0xVault',
    data: '0x3593564c',
    value: '0x00',
    chainId: '8453',
  },
};
