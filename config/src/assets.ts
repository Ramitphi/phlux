import { ASSET_DATA } from './assets.data';
import type { Asset, ChainKey, IssuerToken } from './types';

/**
 * Stock-token registry: verified addresses only (see `assets.data.ts` for sources).
 * Never resolve a token by symbol lookup elsewhere; look-alike tokens are common.
 */
export const ASSETS: Asset[] = ASSET_DATA;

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
