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
  // USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses (verified in spikes/wp-03-quotes)
  cash: {
    chain: 'ethereum',
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    decimals: 6,
    symbol: 'USDC',
  },
  cashRail: 'cctp',
  tradeable: true,
};
