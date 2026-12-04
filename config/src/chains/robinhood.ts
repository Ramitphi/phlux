import type { ChainConfig } from '../types';

// Robinhood Chain mainnet (chain id 4663). Explorer: https://robinhoodchain.blockscout.com
export const robinhood: ChainConfig = {
  key: 'robinhood',
  chainId: 4663,
  name: 'Robinhood Chain',
  kind: 'evm',
  rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'],
  explorerUrl: 'https://robinhoodchain.blockscout.com',
  nativeSymbol: 'ETH',
  usdc: undefined, // TODO(WP-03): verified address
  cashRail: 'none', // TODO(WP-06): verify cash rail (docs/CHAINS.md §4 marks it ⚠️)
  tradeable: true,
};
