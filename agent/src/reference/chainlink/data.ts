// Chainlink equity feeds, verified in spike WP-06 (spikes/wp-06-data/out/feeds.json, 2026-12-04).
// Source: https://docs.chain.link/data-feeds/price-feeds/addresses (reference-data-directory JSON).
// 24/7 semantics: https://docs.chain.link/data-feeds/tokenized-equity-feeds/24-7
import type { ChainKey } from '@phlux/config';

export type FeedHours = '24/5' | '24/7';

export interface ChainlinkFeed {
  chain: Extract<ChainKey, 'base' | 'ethereum'>;
  ticker: string;
  address: `0x${string}`;
  hours: FeedHours;
  heartbeatSec: number;
  /** data.chain.link page, kept for provenance. */
  docsUrl: string;
}

const HB = 86_400;
const feed = (
  chain: ChainlinkFeed['chain'],
  ticker: string,
  address: `0x${string}`,
  hours: FeedHours,
  path: string,
): ChainlinkFeed => ({
  chain,
  ticker,
  address,
  hours,
  heartbeatSec: HB,
  docsUrl: `https://data.chain.link/feeds/${chain}/${chain === 'base' ? 'base' : 'mainnet'}/${path}`,
});

/** In preference order per ticker: Base 24/7, Base 24/5 (Coinbase token), Ethereum 24/5 (underlying). */
export const CHAINLINK_FEEDS: readonly ChainlinkFeed[] = [
  feed('base', 'GOOGL', '0xdD9b9EC942477AA672a15adF91AC5089BD86cD85', '24/7', 'cbgoogl-usd-247'),
  feed('base', 'GOOGL', '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2', '24/5', 'cbgoogl-usd'),
  feed(
    'ethereum',
    'GOOGL',
    '0x4720bcC6f940d709D7e2F510936e611Db07C240E',
    '24/5',
    'googl-usd-kalman-24-5',
  ),
  feed('base', 'NVDA', '0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944', '24/7', 'cbnvda-usd-247'),
  feed('base', 'NVDA', '0x04689a41629776563E6822F76f2e57D148d28513', '24/5', 'cbnvda-usd'),
  feed(
    'ethereum',
    'NVDA',
    '0x2c47b8CD75C818969b398911b70C633e280552d4',
    '24/5',
    'nvda-usd-kalman-24-5',
  ),
  feed('base', 'TSLA', '0xa5Ccd0315346b9A8A1D0AFEcD7Cc4e820e405e96', '24/7', 'cbtsla-usd-247'),
  feed('base', 'TSLA', '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4', '24/5', 'cbtsla-usd'),
  feed(
    'ethereum',
    'TSLA',
    '0xB204328559E17F84eE7A285036AA0d47124F85D5',
    '24/5',
    'tsla-usd-kalman-24-5',
  ),
  // AAPL: Base only (no 24/7 variant, no Ethereum feed).
  feed('base', 'AAPL', '0x787f13dEa48Db0897CbCDD985de77809D837F988', '24/5', 'cbaapl-usd'),
];

export const feedsFor = (ticker: string): ChainlinkFeed[] =>
  CHAINLINK_FEEDS.filter((f) => f.ticker === ticker.toUpperCase());
