// Cross-check reference sources (WP-13a). The policy/ranking layer uses `divergent` as a guardrail.
import type { ReferencePrice } from '@phlux/config';
import type { ReferenceSource } from '../types.local';

export const DEFAULT_DIVERGENCE_BPS = 100;

export interface CheckedReference extends ReferencePrice {
  /** Second source used for the check, when one answered. */
  secondary: { source: string; price: number } | null;
  /** |primary - secondary| / primary in bps; null when only one source answered. */
  divergenceBps: number | null;
  divergent: boolean;
}

export function divergenceBps(primary: number, secondary: number): number {
  return (Math.abs(primary - secondary) / primary) * 10_000;
}

/**
 * Sources are in priority order; unavailable ones are skipped and errors count as no answer.
 * Returns the first answering source's price, checked against the second. null if none answers.
 */
export async function referencePrice(
  asset: string,
  sources: readonly ReferenceSource[],
  opts: { thresholdBps?: number } = {},
): Promise<CheckedReference | null> {
  const threshold = opts.thresholdBps ?? DEFAULT_DIVERGENCE_BPS;
  const results = await Promise.all(
    sources
      .filter((s) => s.available())
      .map((s) =>
        Promise.resolve()
          .then(() => s.price(asset))
          .catch(() => null),
      ),
  );
  const [primary, secondary] = results.filter((r): r is ReferencePrice => r !== null);
  if (!primary) return null;
  const bps = secondary ? divergenceBps(primary.price, secondary.price) : null;
  return {
    ...primary,
    secondary: secondary ? { source: secondary.source, price: secondary.price } : null,
    divergenceBps: bps,
    divergent: bps !== null && bps > threshold,
  };
}
