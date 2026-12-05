import type { ChainConfig } from '../types';

// Arbitrum One (chain id 42161): https://chainlist.org/chain/42161
// RPC: https://arbitrum-one-rpc.publicnode.com · official: https://docs.arbitrum.io/build-decentralized-apps/reference/node-providers
// Vault + cash chain (builder decision, WP-38). Not tradeable for stocks: spike wp-38-arbitrum found no
// Uniswap route for GOOGL/AAPL/NVDA/TSLA xStocks, Ondo or Backed tokens on 42161 (spikes/wp-38-arbitrum).
export const arbitrum: ChainConfig = {
  key: 'arbitrum',
  chainId: 42161,
  name: 'Arbitrum One',
  kind: 'evm',
  rpcUrls: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'],
  explorerUrl: 'https://arbiscan.io',
  nativeSymbol: 'ETH',
  // Native USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
  // (cross-checked against the LI.FI token list and a live Uniswap quote in spikes/wp-38-arbitrum)
  cash: {
    chain: 'arbitrum',
    address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    decimals: 6,
    symbol: 'USDC',
  },
  cashRail: 'cctp',
  tradeable: false, // no stock liquidity on Uniswap (WP-38); flip once a verified stock token routes
};
