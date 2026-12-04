import type { ChainConfig } from '../types';

// Chain id: https://chainlist.org/chain/56 · RPC: https://bsc-rpc.publicnode.com
export const bnb: ChainConfig = {
  key: 'bnb',
  chainId: 56,
  name: 'BNB Chain',
  kind: 'evm',
  rpcUrls: ['https://bsc-rpc.publicnode.com'],
  explorerUrl: 'https://bscscan.com',
  nativeSymbol: 'BNB',
  usdc: undefined, // TODO(WP-03): verified address
  cashRail: 'lifi', // no CCTP for BNB USDC (docs/CHAINS.md §4)
  tradeable: true,
};
