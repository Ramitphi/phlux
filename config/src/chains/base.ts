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
  // USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses (verified in spikes/wp-03-quotes)
  cash: {
    chain: 'base',
    address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: 6,
    symbol: 'USDC',
  },
  cashRail: 'cctp',
  tradeable: true,
};
