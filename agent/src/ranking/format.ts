import type { ChainKey, Quote, ReferencePrice } from '@phlux/config';

export const chainLabel = (c: ChainKey): string => c.charAt(0).toUpperCase() + c.slice(1);
/** "Robinhood GOOGL": chain plus issuer token, since one chain can list several issuers. */
export const venueLabel = (q: Quote): string => `${chainLabel(q.chain)} ${q.token.symbol}`;
export const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
export const bps = (n: number): string => `${n >= 0 ? '+' : ''}${n.toFixed(1)} bps`;

/** q / P_ref − 1 in bps; undefined without a usable reference. */
export function premiumBps(price: number, ref?: ReferencePrice | null): number | undefined {
  if (!ref || !(ref.price > 0)) return undefined;
  return (price / ref.price - 1) * 10_000;
}
