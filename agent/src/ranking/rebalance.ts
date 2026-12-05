import type { CashRail, ChainKey } from '@phlux/config';

/** Cost in USD to move `usd` of cash from one chain to another. Infinity = no rail. */
export type RebalanceCostFn = (from: ChainKey, to: ChainKey, usd: number) => number;

/** CCTP has no protocol fee; ~$0.05 covers the attestation/relay plus destination mint. */
export const CCTP_FIXED_USD = 0.05;
/** LI.FI fixed fee measured in WP-06 (`spikes/wp-06-data/out/lifi.json`): 0.25% of the amount. */
export const LIFI_FEE_BPS = 25;
/** Source-chain gas for a bridge tx, WP-06 measurements (Ethereum ≈ $0.19, L2s ≈ $0.01). */
const SOURCE_GAS_USD: Partial<Record<ChainKey, number>> = {
  ethereum: 0.19,
  base: 0.01,
  robinhood: 0.01,
  arbitrum: 0.01, // WP-38: a USDC swap on 42161 quoted ~$0.008 gas
};
/** Chains with native Circle USDC on CCTP v2: https://developers.circle.com/cctp/cctp-supported-blockchains */
const CCTP_CHAINS: readonly ChainKey[] = ['ethereum', 'base', 'arbitrum'];
const DEFAULT_SOURCE_GAS_USD = 0.05;

/**
 * Rail used for a cash move: CCTP between any two of Ethereum, Base and Arbitrum, LI.FI otherwise
 * (e.g. to Robinhood Chain's USDG). LI.FI has no Hedera route.
 */
export function railFor(from: ChainKey, to: ChainKey): CashRail {
  if (from === to || from === 'hedera' || to === 'hedera') return 'none';
  return CCTP_CHAINS.includes(from) && CCTP_CHAINS.includes(to) ? 'cctp' : 'lifi';
}

/** Default estimator for `rebalanceCost`. Pure; inject a live one (LI.FI quote) in production. */
export const defaultRebalanceCost: RebalanceCostFn = (from, to, usd) => {
  if (usd <= 0 || from === to) return 0;
  const gas = SOURCE_GAS_USD[from] ?? DEFAULT_SOURCE_GAS_USD;
  switch (railFor(from, to)) {
    case 'cctp':
      return CCTP_FIXED_USD + gas;
    case 'lifi':
      return (usd * LIFI_FEE_BPS) / 10_000 + gas;
    default:
      return Infinity;
  }
};
