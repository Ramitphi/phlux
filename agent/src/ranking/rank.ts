import {
  getChain,
  type ChainKey,
  type Quote,
  type RankedVenue,
  type ReferencePrice,
} from '@phlux/config';
import { bps, chainLabel, premiumBps, usd, venueLabel } from './format';
import { defaultRebalanceCost, type RebalanceCostFn } from './rebalance';

export type CashByChain = Partial<Record<ChainKey, number>>;

export interface RankInput {
  /** Quotes for one asset, all on the same side. */
  quotes: Quote[];
  reference?: ReferencePrice | null;
  /** Vault cash (USD stablecoin) per chain. */
  cashByChain: CashByChain;
  /** Order size S in USD. */
  sizeUsd: number;
  rebalanceCost?: RebalanceCostFn;
}

/** Fixed costs above this share of S get called out in `reasons`. */
const FIXED_COST_NOTE_BPS = 50;

interface Rebalance {
  cost: number;
  from?: ChainKey;
  shortfall: number;
}

/**
 * Cheapest way to top up `to` so it holds S: one source chain that alone covers the shortfall.
 * Any chain holding cash can be a source, including non-tradeable vault chains (Arbitrum).
 */
function rebalanceFor(
  to: ChainKey,
  cash: CashByChain,
  size: number,
  fn: RebalanceCostFn,
): Rebalance {
  const shortfall = Math.max(0, size - (cash[to] ?? 0));
  if (shortfall === 0) return { cost: 0, shortfall };
  let best: Rebalance = { cost: Infinity, shortfall };
  for (const [from, held] of Object.entries(cash) as [ChainKey, number][]) {
    if (from === to || held < shortfall) continue;
    const cost = fn(from, to, shortfall);
    if (cost < best.cost) best = { cost, from, shortfall };
  }
  return best;
}

/**
 * Rank venues by effective price (ARCHITECTURE §3):
 *   buy:  effective = q × (1 + (gas + rebal) / S), lower is better
 *   sell: effective = q × (1 − gas / S), higher is better (proceeds need no cash move)
 * Pure and deterministic: ties break on chain, then token symbol.
 */
export function rankQuotes(input: RankInput): RankedVenue[] {
  const { quotes, reference, cashByChain, sizeUsd: S } = input;
  const fn = input.rebalanceCost ?? defaultRebalanceCost;
  if (!(S > 0)) throw new Error('rankQuotes: sizeUsd must be > 0');
  const side = quotes[0]?.side;
  if (quotes.some((q) => q.side !== side)) throw new Error('rankQuotes: mixed buy/sell quotes');
  const buy = side === 'buy';

  const scored = quotes.map((quote) => {
    // A non-tradeable chain (Arbitrum: cash only) is never a buy target.
    if (buy && !getChain(quote.chain).tradeable)
      return {
        quote,
        rebal: { cost: Infinity, shortfall: S },
        effectivePrice: Infinity,
        noTrade: true,
      };
    const rebal = buy ? rebalanceFor(quote.chain, cashByChain, S, fn) : { cost: 0, shortfall: 0 };
    const costShare = (quote.gasUsd + rebal.cost) / S;
    const effectivePrice = buy
      ? quote.avgPrice * (1 + costShare)
      : quote.avgPrice * (1 - costShare);
    return { quote, rebal, effectivePrice, noTrade: false };
  });

  scored.sort(
    (a, b) =>
      (buy ? a.effectivePrice - b.effectivePrice : b.effectivePrice - a.effectivePrice) ||
      a.quote.chain.localeCompare(b.quote.chain) ||
      a.quote.token.symbol.localeCompare(b.quote.token.symbol),
  );

  const best = scored[0]?.effectivePrice ?? NaN;
  return scored.map(({ quote, rebal, effectivePrice, noTrade }, i) => {
    const premium = premiumBps(quote.avgPrice, reference);
    const label = venueLabel(quote);
    const reasons: string[] = [];
    const reachable = Number.isFinite(effectivePrice);

    if (noTrade) {
      reasons.push(`${label}: not a buy target, ${chainLabel(quote.chain)} is cash-only`);
    } else if (!reachable) {
      reasons.push(`${label}: unreachable, no cash rail can fund ${usd(rebal.shortfall)} here`);
    } else if (i === 0) {
      reasons.push(`${label}: best ${buy ? 'price' : 'proceeds'} at ${usd(effectivePrice)}/share`);
    } else {
      const gap = (Math.abs(effectivePrice - best) / best) * 10_000;
      reasons.push(`${label}: ${gap.toFixed(1)} bps ${buy ? 'dearer' : 'lower'} than best`);
    }
    if (buy && reachable) {
      reasons.push(
        rebal.cost === 0
          ? `${label}: cash on hand`
          : `${label}: moving ${usd(rebal.shortfall)} from ${chainLabel(rebal.from!)} costs ${usd(rebal.cost)}`,
      );
    }
    if ((quote.gasUsd / S) * 10_000 >= FIXED_COST_NOTE_BPS) {
      const what = quote.venue === 'sodax' ? 'fixed fee' : 'gas';
      reasons.push(`${label}: +${usd(quote.gasUsd)} ${what} dominates at ${usd(S)}`);
    }
    if (premium !== undefined) reasons.push(`${label}: ${bps(premium)} vs ${reference!.source}`);

    return {
      quote,
      effectivePrice,
      ...(premium !== undefined ? { premiumBps: premium } : {}),
      rebalanceCostUsd: rebal.cost,
      rank: i + 1,
      reasons,
    };
  });
}
