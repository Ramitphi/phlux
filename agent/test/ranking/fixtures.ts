import type { ChainKey, Issuer, Quote, ReferencePrice, Side, VenueKind } from '@phlux/config';

// Real Uniswap Trading API quotes from WP-03, 2026-12-04T14:17:59Z
// (branch claude/wp-03-quotes, spikes/wp-03-quotes/out/quotes.json): implied price + gasFeeUSD.
// The SODAX/Hedera rows are synthetic: price near reference, $0.53 fixed fee in gasUsd (WP-05 brief).
type Row = [
  asset: string,
  chain: ChainKey,
  issuer: Issuer,
  symbol: string,
  side: Side,
  size: number,
  px: number,
  gas: number,
];
const ROWS: Row[] = [
  ['GOOGL', 'ethereum', 'ondo', 'GOOGLon', 'buy', 10, 291.448, 0.1724],
  ['GOOGL', 'base', 'coinbase', 'GOOGLc', 'buy', 10, 289.253, 0.0033],
  ['GOOGL', 'robinhood', 'robinhood', 'GOOGL', 'buy', 10, 289.241, 0.0082],
  ['GOOGL', 'hedera', 'sodax', 'GOOGLs', 'buy', 10, 289.2, 0.53],
  ['GOOGL', 'robinhood', 'robinhood', 'GOOGL', 'buy', 100, 289.253, 0.0068],
  ['GOOGL', 'base', 'coinbase', 'GOOGLc', 'buy', 100, 289.467, 0.0033],
  ['GOOGL', 'ethereum', 'ondo', 'GOOGLon', 'sell', 100, 287.114, 0.1641],
  ['GOOGL', 'base', 'coinbase', 'GOOGLc', 'sell', 100, 288.543, 0.0071],
  ['GOOGL', 'robinhood', 'robinhood', 'GOOGL', 'sell', 100, 288.916, 0.0068],
  ['GOOGL', 'robinhood', 'ondo', 'GOOGLon', 'sell', 100, 289.487, 0.0123],
  ['TSLA', 'ethereum', 'ondo', 'TSLAon', 'buy', 1000, 419.707, 0],
  ['TSLA', 'base', 'coinbase', 'TSLAc', 'buy', 1000, 420.254, 0.0076],
  ['TSLA', 'robinhood', 'robinhood', 'TSLA', 'buy', 1000, 419.586, 0.0083],
  ['TSLA', 'robinhood', 'ondo', 'TSLAon', 'buy', 1000, 419.737, 0.0115],
];

const venueOf = (c: ChainKey): VenueKind => (c === 'hedera' ? 'sodax' : 'uniswap');

export function quote(r: Row): Quote {
  const [asset, chain, issuer, symbol, side, size, px, gas] = r;
  return {
    venue: venueOf(chain),
    chain,
    token: {
      chain,
      asset,
      issuer,
      symbol,
      address: `0x${symbol}-${chain}`,
      decimals: 18,
      source: 'test',
    },
    side,
    amountIn: '0',
    amountOut: '0',
    avgPrice: px,
    gasUsd: gas,
    quotedAt: '2026-12-04T14:17:59.932Z',
  };
}

export const quotes = (asset: string, side: Side, size: number): Quote[] =>
  ROWS.filter((r) => r[0] === asset && r[4] === side && r[5] === size).map(quote);

export const ref = (asset: string, price: number): ReferencePrice => ({
  asset,
  price,
  source: 'pyth',
  updatedAt: '2026-12-04T14:18:00Z',
  marketOpen: true,
});
