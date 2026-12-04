import type { ChainConfig } from '../types';

// Chain id: https://chainlist.org/chain/1 · RPC: https://ethereum-rpc.publicnode.com
export const ethereum: ChainConfig = {
  key: 'ethereum',
  chainId: 1,
  name: 'Ethereum',
  kind: 'evm',
  rpcUrls: ['https://ethereum-rpc.publicnode.com'],
  explorerUrl: 'https://etherscan.io',
  nativeSymbol: 'ETH',
  usdc: undefined, // TODO(WP-03): verified address
  cashRail: 'cctp',
  tradeable: true,
};
