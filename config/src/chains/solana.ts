import type { ChainConfig } from '../types';

// Public RPC: https://solana.com/docs/references/clusters · Explorer: https://solscan.io
// Read-only price reference in v1 (docs/CHAINS.md §4), so not tradeable.
export const solana: ChainConfig = {
  key: 'solana',
  chainId: null,
  name: 'Solana',
  kind: 'solana',
  rpcUrls: ['https://api.mainnet-beta.solana.com'],
  explorerUrl: 'https://solscan.io',
  nativeSymbol: 'SOL',
  cash: undefined, // not needed: Solana is read-only in v1
  cashRail: 'none',
  tradeable: false,
};
