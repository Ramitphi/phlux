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
  // USDG (Paxos Global Dollar): the cash leg the Uniswap Trading API routes through on 4663 and
  // LI.FI's stablecoin there; no Circle USDC exists on Robinhood Chain (spikes/wp-03-quotes, wp-06-data).
  // https://robinhoodchain.blockscout.com/token/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
  cash: {
    chain: 'robinhood',
    address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    decimals: 6,
    symbol: 'USDG',
  },
  cashRail: 'lifi', // LI.FI intents Base USDC -> Robinhood USDG, ~0.25% (spikes/wp-06-data §3)
  tradeable: true,
};
