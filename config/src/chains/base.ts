import type { ChainConfig } from '../types';

// Chain id: https://chainlist.org/chain/8453 · RPC: https://base-rpc.publicnode.com
export const base: ChainConfig = {
  key: 'base',
  chainId: 8453,
  name: 'Base',
  kind: 'evm',
  rpcUrls: ['https://base-rpc.publicnode.com'],
  explorerUrl: 'https://basescan.org',
  nativeSymbol: 'ETH',
  usdc: undefined, // TODO(WP-03): verified address
  cashRail: 'cctp',
  tradeable: true,
};
