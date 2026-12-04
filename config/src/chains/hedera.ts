import type { ChainConfig } from '../types';

// Hedera mainnet EVM chain id 295: https://docs.hedera.com/hedera/core-concepts/smart-contracts/deploying-smart-contracts/json-rpc-relay
// RPC: https://mainnet.hashio.io/api · Explorer: https://hashscan.io/mainnet
export const hedera: ChainConfig = {
  key: 'hedera',
  chainId: 295,
  name: 'Hedera',
  kind: 'hedera',
  rpcUrls: ['https://mainnet.hashio.io/api'],
  explorerUrl: 'https://hashscan.io/mainnet',
  nativeSymbol: 'HBAR',
  usdc: undefined, // TODO(WP-03): verified address
  cashRail: 'hashport', // TODO(WP-05): verify
  tradeable: true, // via SODAX (docs/CHAINS.md §4)
};
