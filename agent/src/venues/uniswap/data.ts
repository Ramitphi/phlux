// Static data for the Uniswap venue. A later PR moves these into `config/` (see README Follow-ups).
import type { ChainKey } from '@phlux/config';

/** Uniswap Trading API. Docs: https://api-docs.uniswap.org/introduction */
export const TRADE_API = 'https://trade-api.gateway.uniswap.org/v1';

/**
 * Chains this venue can quote on, with their EVM chain ids. BNB is dropped (WP-03 found no usable
 * liquidity). Arbitrum is listed so it lights up once a verified stock token exists there, but the
 * pipeline only quotes `tradeable` chains and Arbitrum is not (WP-38: no stock routes on 42161).
 */
export const CHAIN_IDS: Partial<Record<ChainKey, number>> = {
  ethereum: 1,
  base: 8453,
  robinhood: 4663,
  arbitrum: 42161,
};

export interface CashToken {
  symbol: string;
  address: `0x${string}`;
  decimals: number;
  source: string;
}

/**
 * Cash leg per chain. Verified in spike WP-03 (`spikes/wp-03-quotes/out/tokens.json`).
 * Robinhood Chain has no Circle USDC; the Trading API routes through Paxos USDG there.
 */
export const CASH: Partial<Record<ChainKey, CashToken>> = {
  ethereum: {
    symbol: 'USDC',
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    decimals: 6,
    source: 'https://developers.circle.com/stablecoins/usdc-contract-addresses',
  },
  base: {
    symbol: 'USDC',
    address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: 6,
    source: 'https://developers.circle.com/stablecoins/usdc-contract-addresses',
  },
  arbitrum: {
    symbol: 'USDC',
    address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    decimals: 6,
    source: 'https://developers.circle.com/stablecoins/usdc-contract-addresses',
  },
  robinhood: {
    symbol: 'USDG',
    address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    decimals: 6,
    source:
      'Paxos Global Dollar; the USDG leg the Trading API routes through on 4663 (spike WP-03)',
  },
};

/**
 * Shares represented by one token, keyed by lower-case token address. Default is 1.
 * Coinbase B20 tokens on Base expose `multiplier()` (18-dec WAD); snapshot read on 2026-12-04
 * via eth_call on https://mainnet.base.org. It changes on corporate actions, so treat as a fallback
 * (live read is a follow-up). Token list: https://docs.base.org/specifications/b20/tokenized-stocks-on-base
 */
export const SHARES_PER_TOKEN: Record<string, number> = {
  '0xb2000000000000000000002d0ba3164cc74f58b7': 1.000377, // GOOGLc
  '0xb200000000000000000000c2e324d24d7eecd1fb': 1.0005, // AAPLc
  '0xb20000000000000000000078ee7ce2fe4908108c': 1.000538, // NVDAc
};
