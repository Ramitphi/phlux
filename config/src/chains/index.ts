import type { ChainConfig, ChainKey } from '../types';
import { arbitrum } from './arbitrum';
import { base } from './base';
import { ethereum } from './ethereum';
import { hedera } from './hedera';
import { robinhood } from './robinhood';
import { solana } from './solana';

export const CHAINS: Record<ChainKey, ChainConfig> = {
  ethereum,
  base,
  robinhood,
  arbitrum,
  hedera,
  solana,
};

export const CHAIN_KEYS = Object.keys(CHAINS) as ChainKey[];

export function getChain(key: ChainKey): ChainConfig {
  return CHAINS[key];
}

/** RPC URLs for a chain, with an optional `RPC_URL_<CHAIN>` env override tried first. */
export function rpcUrlsFor(key: ChainKey, env: Record<string, string | undefined> = {}): string[] {
  const override = env[`RPC_URL_${key.toUpperCase()}`]?.trim();
  const defaults = CHAINS[key].rpcUrls;
  return override ? [override, ...defaults.filter((u) => u !== override)] : [...defaults];
}
