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

/**
 * Chains a PhluxVault is deployed on (builder decision, WP-38): the single source of truth for every
 * vault/cash/address list. Ethereum is quote-only (no vault). Not every vault chain is `tradeable`:
 * Arbitrum holds USDC as a rebalancing source but has no stock routes.
 */
export const VAULT_CHAINS = [
  'base',
  'robinhood',
  'arbitrum',
] as const satisfies readonly ChainKey[];
export type VaultChainKey = (typeof VAULT_CHAINS)[number];

export const isVaultChain = (key: ChainKey): key is VaultChainKey =>
  (VAULT_CHAINS as readonly ChainKey[]).includes(key);

export function getChain(key: ChainKey): ChainConfig {
  return CHAINS[key];
}

/** RPC URLs for a chain, with an optional `RPC_URL_<CHAIN>` env override tried first. */
export function rpcUrlsFor(key: ChainKey, env: Record<string, string | undefined> = {}): string[] {
  const override = env[`RPC_URL_${key.toUpperCase()}`]?.trim();
  const defaults = CHAINS[key].rpcUrls;
  return override ? [override, ...defaults.filter((u) => u !== override)] : [...defaults];
}
