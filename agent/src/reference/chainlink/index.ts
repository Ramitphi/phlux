// Chainlink reference source (WP-13a). Reads AggregatorV3 `latestRoundData` + `decimals` offchain.
import { rpcUrlsFor, type ReferencePrice } from '@phlux/config';
import { createPublicClient, http, parseAbi } from 'viem';
import type { ReferenceSource } from '../../types.local';
import { logger } from '../../logger';
import { feedsFor, type ChainlinkFeed } from './data';
import { in24x5Session } from './session';

const AGGREGATOR_ABI = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

/** The one viem method we use; lets tests pass a mock. */
export interface FeedReader {
  readContract(args: {
    address: `0x${string}`;
    abi: typeof AGGREGATOR_ABI;
    functionName: 'decimals' | 'latestRoundData';
  }): Promise<unknown>;
}

export interface ChainlinkPrice extends ReferencePrice {
  stalenessSec: number;
  feed: Pick<ChainlinkFeed, 'chain' | 'address' | 'hours'>;
}

/**
 * Market open = the 24/5 session is live and the feed is within its heartbeat.
 * Off-session: false (24/5 feeds stop publishing; expected). In-session but stale: null
 * (holiday or outage; unknown). A stale 24/7 feed is also null since it should always publish.
 */
export function marketOpenFor(
  feed: ChainlinkFeed,
  stalenessSec: number,
  now: Date,
): boolean | null {
  const fresh = stalenessSec <= feed.heartbeatSec;
  if (!in24x5Session(now)) return feed.hours === '24/7' && !fresh ? null : false;
  return fresh ? true : null;
}

export interface ChainlinkOptions {
  readers?: Partial<Record<ChainlinkFeed['chain'], FeedReader>>;
  now?: () => Date;
}

export function createChainlinkReference(opts: ChainlinkOptions = {}): ReferenceSource {
  const readers = { ...opts.readers };
  const now = opts.now ?? (() => new Date());
  const readerFor = (chain: ChainlinkFeed['chain']): FeedReader =>
    (readers[chain] ??= createPublicClient({
      transport: http(rpcUrlsFor(chain, process.env)[0]),
    }) as unknown as FeedReader);

  async function read(feed: ChainlinkFeed, asset: string): Promise<ChainlinkPrice | null> {
    const r = readerFor(feed.chain);
    const [decimals, round] = await Promise.all([
      r.readContract({ address: feed.address, abi: AGGREGATOR_ABI, functionName: 'decimals' }),
      r.readContract({
        address: feed.address,
        abi: AGGREGATOR_ABI,
        functionName: 'latestRoundData',
      }),
    ]);
    const [, answer, , updatedAt] = round as readonly [bigint, bigint, bigint, bigint, bigint];
    if (answer <= 0n || updatedAt === 0n) return null; // Chainlink advises rejecting these
    const t = now();
    const stalenessSec = Math.max(0, Math.floor(t.getTime() / 1000) - Number(updatedAt));
    return {
      asset,
      price: Number(answer) / 10 ** Number(decimals),
      source: 'chainlink',
      updatedAt: new Date(Number(updatedAt) * 1000).toISOString(),
      marketOpen: marketOpenFor(feed, stalenessSec, t),
      stalenessSec,
      feed: { chain: feed.chain, address: feed.address, hours: feed.hours },
    };
  }

  return {
    id: 'chainlink',
    available: () => true, // public RPC fallback always exists
    async price(asset) {
      for (const feed of feedsFor(asset)) {
        try {
          const p = await read(feed, asset.toUpperCase());
          if (p) return p;
        } catch (err) {
          logger.warn({ err, feed: feed.address, chain: feed.chain }, 'chainlink read failed');
        }
      }
      return null;
    },
  };
}

export const reference: ReferenceSource = createChainlinkReference();
