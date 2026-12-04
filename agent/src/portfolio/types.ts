// Portfolio types (WP-34). Local to the agent; candidates for @phlux/config if the web app needs them.
import type { ChainKey } from '@phlux/config';

/** 'other' = an HTS token not in @phlux/config (listed by id, unpriced). */
export type HoldingKind = 'cash' | 'stock' | 'native' | 'other';

/** A raw balance before pricing. `priceKey` is what the pricer resolves (asset symbol, 'USD', 'ETH', 'HBAR'). */
export interface RawHolding {
  chain: ChainKey;
  symbol: string;
  kind: HoldingKind;
  /** Human units. */
  amount: string;
  token: string;
  explorerUrl: string;
  priceKey: string | null;
}

export interface Holding extends Omit<RawHolding, 'priceKey'> {
  valueUsd: number | null;
}

export interface Portfolio {
  totalUsd: number;
  holdings: Holding[];
  errors: { chain: ChainKey; error: string }[];
  pricedAt: string;
}
