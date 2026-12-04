import type { IssuerToken, Quote, ReferencePrice } from '@phlux/config';
import { bps, premiumBps, usd, venueLabel } from './format';
import type { CashByChain } from './rank';
import { defaultRebalanceCost, type RebalanceCostFn } from './rebalance';

export interface Holding {
  token: IssuerToken;
  shares: number;
}

export interface RelocationInput {
  holdings: Holding[];
  /** Sell quotes for held tokens and buy quotes for alternatives (same asset). */
  quotes: Quote[];
  reference?: ReferencePrice | null;
  /** Minimum net gain, in bps of the sale notional, to flag a trade. */
  thresholdBps: number;
  /** Omit to assume the buy chain already holds enough cash (CHAINS.md §3). */
  cashByChain?: CashByChain;
  rebalanceCost?: RebalanceCostFn;
}

export interface RelocationCandidate {
  asset: string;
  sell: Quote;
  buy: Quote;
  shares: number;
  notionalUsd: number;
  /** shares × (bid_A − ask_B). */
  grossUsd: number;
  /** gas_A + gas_B + cash rebalance A → B when B lacks cash. */
  costUsd: number;
  netUsd: number;
  netBps: number;
  reasons: string[];
}

const sameToken = (a: IssuerToken, b: IssuerToken) =>
  a.chain === b.chain && a.address.toLowerCase() === b.address.toLowerCase();

/**
 * Relocation rule (ARCHITECTURE §3): sell X on A and buy the same asset on B (another chain
 * or another issuer) when bid_A − ask_B beats every cost by more than `thresholdBps`.
 * Prices are per share from the quotes; exposure is unchanged and no stock token is bridged.
 */
export function relocationOpportunity(input: RelocationInput): RelocationCandidate[] {
  const { holdings, quotes, reference, thresholdBps, cashByChain } = input;
  const fn = input.rebalanceCost ?? defaultRebalanceCost;
  const out: RelocationCandidate[] = [];

  for (const h of holdings) {
    if (!(h.shares > 0)) continue;
    const sells = quotes.filter((q) => q.side === 'sell' && sameToken(q.token, h.token));
    const buys = quotes.filter(
      (q) => q.side === 'buy' && q.token.asset === h.token.asset && !sameToken(q.token, h.token),
    );
    for (const sell of sells) {
      for (const buy of buys) {
        const notionalUsd = h.shares * sell.avgPrice;
        const buyCost = h.shares * buy.avgPrice;
        // Same chain: the sale proceeds fund the buy.
        const short =
          cashByChain && buy.chain !== sell.chain
            ? Math.max(0, buyCost - (cashByChain[buy.chain] ?? 0))
            : 0;
        const rebal = short > 0 ? fn(sell.chain, buy.chain, short) : 0;
        const grossUsd = notionalUsd - buyCost;
        const costUsd = sell.gasUsd + buy.gasUsd + rebal;
        const netUsd = grossUsd - costUsd;
        const netBps = (netUsd / notionalUsd) * 10_000;
        if (!Number.isFinite(netBps) || netBps <= thresholdBps) continue;

        const reasons = [
          `sell ${venueLabel(sell)} at ${usd(sell.avgPrice)}, buy ${venueLabel(buy)} at ${usd(buy.avgPrice)}`,
          `net ${usd(netUsd)} (${bps(netBps)}) after ${usd(costUsd)} costs, threshold ${thresholdBps} bps`,
        ];
        const pa = premiumBps(sell.avgPrice, reference);
        const pb = premiumBps(buy.avgPrice, reference);
        if (pa !== undefined && pb !== undefined) {
          reasons.push(
            `vs ${reference!.source}: ${venueLabel(sell)} ${bps(pa)}, ${venueLabel(buy)} ${bps(pb)}`,
          );
        }
        out.push({
          asset: h.token.asset,
          sell,
          buy,
          shares: h.shares,
          notionalUsd,
          grossUsd,
          costUsd,
          netUsd,
          netBps,
          reasons,
        });
      }
    }
  }
  return out.sort((a, b) => b.netUsd - a.netUsd || a.buy.chain.localeCompare(b.buy.chain));
}
