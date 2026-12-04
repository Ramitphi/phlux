import type { ChainKey, Issuer } from './types';

// Reference-price feeds per asset, verified in spikes/wp-06-data (2026-12-04).
// Chainlink proxies come from Chainlink's reference-data-directory, the JSON behind
// https://docs.chain.link/data-feeds/price-feeds/addresses; each entry links its data.chain.link page.
// Semantics: https://docs.chain.link/data-feeds/tokenized-equity-feeds
// - 24/5 feeds stop publishing (even heartbeats) Fri 20:00 to Sun 20:00 ET; 24/7 feeds keep going.
// - No onchain market-status flag. Reject answer <= 0; treat staleness > 2 x heartbeat as stale.
// Gap: no Chainlink AAPL feed on Ethereum; use Base `Coinbase AAPL` or Pyth.

/** '24/5' / '24/7' = Chainlink sessions; 'regular' = Pyth NYSE-hours feed. */
export type FeedHours = '24/5' | '24/7' | 'regular';
/** 'underlying' = the stock's price; 'token' = an issuer token's value (price x issuer multiplier). */
export type FeedPriceType = 'underlying' | 'token';

export interface ChainlinkFeed {
  asset: string;
  chain: ChainKey;
  name: string;
  /** AggregatorV3 proxy address. */
  proxy: string;
  decimals: number;
  heartbeatSec: number;
  deviationPct: number;
  hours: Exclude<FeedHours, 'regular'>;
  priceType: FeedPriceType;
  /** Set when `priceType` is 'token'. */
  issuer?: Issuer;
  source: string;
}

export interface PythFeed {
  asset: string;
  symbol: string;
  /** Pyth price feed id (Hermes needs an API key since 2026-08-26). */
  id: string;
  hours: Exclude<FeedHours, '24/5'>;
  source: string;
}

const CL = { decimals: 8, heartbeatSec: 86_400, deviationPct: 0.5 } as const;
// Ids discovered via Hermes (https://docs.pyth.network/price-feeds/core/api-reference).
const pythSource = (asset: string) =>
  `https://hermes.pyth.network/v2/price_feeds?query=${asset}&asset_type=equity`;

export const CHAINLINK_FEEDS: ChainlinkFeed[] = [
  {
    ...CL,
    asset: 'GOOGL',
    chain: 'base',
    name: 'Coinbase GOOGL',
    proxy: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2',
    hours: '24/5',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbgoogl-usd',
  },
  {
    ...CL,
    asset: 'GOOGL',
    chain: 'base',
    name: 'Coinbase GOOGL (24/7)',
    proxy: '0xdD9b9EC942477AA672a15adF91AC5089BD86cD85',
    hours: '24/7',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbgoogl-usd-247',
  },
  {
    ...CL,
    asset: 'GOOGL',
    chain: 'ethereum',
    name: 'GOOGL-USD (24/5)',
    proxy: '0x4720bcC6f940d709D7e2F510936e611Db07C240E',
    hours: '24/5',
    priceType: 'underlying',
    source: 'https://data.chain.link/feeds/ethereum/mainnet/googl-usd-kalman-24-5',
  },
  {
    ...CL,
    asset: 'AAPL',
    chain: 'base',
    name: 'Coinbase AAPL',
    proxy: '0x787f13dEa48Db0897CbCDD985de77809D837F988',
    hours: '24/5',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbaapl-usd',
  },
  {
    ...CL,
    asset: 'NVDA',
    chain: 'base',
    name: 'Coinbase NVDA',
    proxy: '0x04689a41629776563E6822F76f2e57D148d28513',
    hours: '24/5',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbnvda-usd',
  },
  {
    ...CL,
    asset: 'NVDA',
    chain: 'base',
    name: 'Coinbase NVDA (24/7)',
    proxy: '0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944',
    hours: '24/7',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbnvda-usd-247',
  },
  {
    ...CL,
    asset: 'NVDA',
    chain: 'ethereum',
    name: 'NVDA-USD (24/5)',
    proxy: '0x2c47b8CD75C818969b398911b70C633e280552d4',
    hours: '24/5',
    priceType: 'underlying',
    source: 'https://data.chain.link/feeds/ethereum/mainnet/nvda-usd-kalman-24-5',
  },
  {
    ...CL,
    asset: 'TSLA',
    chain: 'base',
    name: 'Coinbase TSLA',
    proxy: '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4',
    hours: '24/5',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbtsla-usd',
  },
  {
    ...CL,
    asset: 'TSLA',
    chain: 'base',
    name: 'Coinbase TSLA (24/7)',
    proxy: '0xa5Ccd0315346b9A8A1D0AFEcD7Cc4e820e405e96',
    hours: '24/7',
    priceType: 'token',
    issuer: 'coinbase',
    source: 'https://data.chain.link/feeds/base/base/cbtsla-usd-247',
  },
  {
    ...CL,
    asset: 'TSLA',
    chain: 'ethereum',
    name: 'TSLA-USD (24/5)',
    proxy: '0xB204328559E17F84eE7A285036AA0d47124F85D5',
    hours: '24/5',
    priceType: 'underlying',
    source: 'https://data.chain.link/feeds/ethereum/mainnet/tsla-usd-kalman-24-5',
  },
  {
    ...CL,
    asset: 'TSLA',
    chain: 'ethereum',
    name: 'TSLAon-USD (Calculated)',
    proxy: '0x89904B6fcF8dAD1e5DA47dFdF69fC38Ad6be0bd5',
    hours: '24/5',
    priceType: 'token',
    issuer: 'ondo',
    source:
      'https://data.chain.link/feeds/ethereum/mainnet/tslaon-usd-calculated-kalman-shared-svr',
  },
  {
    ...CL,
    asset: 'TSLA',
    chain: 'ethereum',
    name: 'TSLAon / USD (Ondo API)',
    proxy: '0x737401E0D1299D8A85b653Fd52823501f4FE0be0',
    hours: '24/5',
    priceType: 'token',
    issuer: 'ondo',
    source: 'https://data.chain.link/feeds/ethereum/mainnet/tslaon-usd-shared-svr',
  },
];

export const PYTH_FEEDS: PythFeed[] = [
  {
    asset: 'GOOGL',
    symbol: 'Equity.US.GOOGL/USD',
    id: '0x5a48c03e9b9cb337801073ed9d166817473697efff0d138874e0f6a33d6d5aa6',
    hours: 'regular',
    source: pythSource('GOOGL'),
  },
  {
    asset: 'GOOGL',
    symbol: 'Equity.Index.GOOGL/USD',
    id: '0xad519718d387de4f0d7d29ea16a3730ce42e49c59fef6fba6fc9bac477645f6f',
    hours: '24/7',
    source: pythSource('GOOGL'),
  },
  {
    asset: 'AAPL',
    symbol: 'Equity.US.AAPL/USD',
    id: '0x49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688',
    hours: 'regular',
    source: pythSource('AAPL'),
  },
  {
    asset: 'AAPL',
    symbol: 'Equity.Index.AAPL/USD',
    id: '0xaaba35e6f33fb973bb2201d48a79ae24795affa6ba8bd50a93dcaf7da0030f36',
    hours: '24/7',
    source: pythSource('AAPL'),
  },
  {
    asset: 'NVDA',
    symbol: 'Equity.US.NVDA/USD',
    id: '0xb1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593',
    hours: 'regular',
    source: pythSource('NVDA'),
  },
  {
    asset: 'NVDA',
    symbol: 'Equity.Index.NVDA/USD',
    id: '0xa470c4ac46f44b547b2cba52338f311fb642b79375ce5f0cfd5cb5b99227b852',
    hours: '24/7',
    source: pythSource('NVDA'),
  },
  {
    asset: 'TSLA',
    symbol: 'Equity.US.TSLA/USD',
    id: '0x16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1',
    hours: 'regular',
    source: pythSource('TSLA'),
  },
  {
    asset: 'TSLA',
    symbol: 'Equity.Index.TSLA/USD',
    id: '0xe6da44bff5b8b06897a3739dd331b440d6662595bb862e37046892c568ae3fc0',
    hours: '24/7',
    source: pythSource('TSLA'),
  },
];

/** Chainlink and Pyth feeds for `asset` (symbol, case-insensitive). */
export function feedsFor(asset: string): { chainlink: ChainlinkFeed[]; pyth: PythFeed[] } {
  const symbol = asset.toUpperCase();
  return {
    chainlink: CHAINLINK_FEEDS.filter((f) => f.asset === symbol),
    pyth: PYTH_FEEDS.filter((f) => f.asset === symbol),
  };
}
