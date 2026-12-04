// SODAX-on-Hedera constants. All values verified in the WP-05 spike (branch claude/wp-05-hedera,
// spikes/wp-05-hedera/out/{tokens,quotes-googl}.json, captured 2026-12-04).
import type { IssuerToken } from '@phlux/config';

// Source: https://docs.sodax.com/developers/http-api/swaps · https://docs.sodax.com/developers/http-api/oracle
export const SODAX_API = process.env.SODAX_API_URL ?? 'https://api.sodax.com';
// Source: https://docs.hedera.com/hedera/sdks-and-apis/rest-api (SODAX stock tokens live on mainnet only)
export const MIRROR_URL =
  process.env.HEDERA_MIRROR_URL ?? 'https://mainnet-public.mirrornode.hedera.com';

/** SODAX relay chain id for Hedera, as used in `/v1/intent/oracle` rows. */
export const SODAX_HEDERA_CHAIN_ID = '18501';
export const SODAX_CHAIN_KEY = 'hedera';

export interface CashToken {
  symbol: 'USDC' | 'HBAR';
  /** EVM address SODAX uses for the token (HTS long-zero, or 0x0 for native HBAR). */
  address: `0x${string}`;
  /** Hedera token id; undefined for native HBAR. */
  tokenId?: string;
  /** Decimals SODAX expects (HBAR = 8 tinybar, not 18 wei). */
  decimals: number;
}

// Source: GET https://api.sodax.com/v1/swaps/tokens/hedera
export const USDC: CashToken = {
  symbol: 'USDC',
  address: '0x000000000000000000000000000000000006f89a',
  tokenId: '0.0.456858',
  decimals: 6,
};
export const HBAR: CashToken = {
  symbol: 'HBAR',
  address: '0x0000000000000000000000000000000000000000',
  decimals: 8,
};

/** Demo stock. Source: GET https://api.sodax.com/v1/swaps/tokens/hedera + mirror /api/v1/tokens/0.0.10880462 */
export const GOOGL_HEDERA: IssuerToken = {
  chain: 'hedera',
  address: '0.0.10880462',
  decimals: 8,
  symbol: 'GOOGL',
  asset: 'GOOGL',
  issuer: 'sodax',
  source: 'https://api.sodax.com/v1/swaps/tokens/hedera',
};

// Cost model `fixed + bps` (spike §2): USDC-in pays a flat ~$0.53 whatever the size; HBAR-in has no fixed part.
export const USDC_FIXED_COST_USD = 0.53;
/** Below this, quotes fail with "Input amount too low" (code -23); $1 rejected, $2 filled. */
export const MIN_ORDER_USD = 2;
/** Pay in HBAR below this size: the $0.53 fixed USDC cost is ≥ 0.5% here, HBAR-in was 0.08–0.42%. */
export const HBAR_INPUT_BELOW_USD = 100;
/** SODAX API error code for an order below the minimum. */
export const SODAX_ERR_TOO_LOW = -23;

/** `0.0.N` → HTS long-zero EVM address. */
export const tokenIdToEvm = (id: string): `0x${string}` =>
  `0x${BigInt(id.split('.')[2]!).toString(16).padStart(40, '0')}`;
