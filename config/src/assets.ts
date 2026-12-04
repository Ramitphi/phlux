import type { Asset, ChainKey, IssuerToken } from './types';

/**
 * Stock-token registry. Intentionally empty: entries are added only once a spike
 * (WP-03/WP-05) has verified the address, each with its official `source` URL.
 */
export const ASSETS: Asset[] = [];

/** All issuer tokens for `asset` (symbol, case-insensitive) on `chain`. */
export function tokensFor(
  asset: string,
  chain: ChainKey,
  registry: readonly Asset[] = ASSETS,
): IssuerToken[] {
  const symbol = asset.toUpperCase();
  const entry = registry.find((a) => a.symbol.toUpperCase() === symbol);
  return entry ? entry.tokens.filter((t) => t.chain === chain) : [];
}
