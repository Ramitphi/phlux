// EIP-712 domains of each vault chain's cash token, for EIP-3009 TransferWithAuthorization (WP-52).
// chainId + verifyingContract come from @phlux/config (`getChain(c).cash`); only name/version live here.
import type { Address } from 'viem';
import { getChain, type ChainKey } from '@phlux/config';

const NAME_VERSION: Partial<Record<ChainKey, { name: string; version: string }>> = {
  // Base USDC (FiatTokenV2_2) 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913: name() "USD Coin",
  // version() "2"; DOMAIN_SEPARATOR verified on-chain. https://basescan.org/token/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913
  base: { name: 'USD Coin', version: '2' },
  // Robinhood USDG (Paxos Global Dollar) 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168: domain separator
  // matches 0x7a3d7400…2036; exposes authorizationState + TRANSFER_WITH_AUTHORIZATION_TYPEHASH 0x7c7c6cdb…2267.
  // https://robinhoodchain.blockscout.com/token/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
  robinhood: { name: 'Global Dollar', version: '1' },
  // Arbitrum native USDC (FiatTokenV2_2) 0xaf88d065e77c8cC2239327C5EDb3A432268e5831: "USD Coin" / "2".
  // https://arbiscan.io/token/0xaf88d065e77c8cc2239327c5edb3a432268e5831
  arbitrum: { name: 'USD Coin', version: '2' },
};

export interface CashDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

/** The cash token's EIP-3009 domain on `chain`, or null when unsupported. */
export function cashDomain(chain: ChainKey): CashDomain | null {
  const nv = NAME_VERSION[chain];
  const cfg = getChain(chain);
  if (!nv || !cfg.chainId || !cfg.cash?.address.startsWith('0x')) return null;
  return { ...nv, chainId: cfg.chainId, verifyingContract: cfg.cash.address as Address };
}
