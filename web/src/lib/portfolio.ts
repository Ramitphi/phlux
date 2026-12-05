// Portfolio page data: client for GET /v1/ui/portfolio plus pure helpers (unit-tested).
// Response types are defined here, not imported from agent/ (web must not depend on agent).
import type { ChainKey } from '@phlux/config';

/** localStorage key for the user's Hedera account id, shared with the Invest page. */
export const HEDERA_ACCOUNT_KEY = 'phlux.hederaAccount';

export type HoldingKind = 'cash' | 'stock' | 'native';

export interface UiHolding {
  chain: ChainKey | string;
  symbol: string;
  kind: HoldingKind;
  /** Whole-token decimal string. */
  amount: string;
  /** null = no price available. */
  valueUsd: number | null;
  token: string;
  explorerUrl: string;
}

export interface UiPortfolio {
  totalUsd: number;
  holdings: UiHolding[];
  errors: { chain: string; error: string }[];
  pricedAt: string;
}

export interface PortfolioQuery {
  evm?: string;
  hedera?: string;
}

export function isHederaAccountId(s: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(s.trim());
}

/** Query string for the portfolio route, or null when there is nothing to look up. */
export function portfolioPath(q: PortfolioQuery): string | null {
  const params = new URLSearchParams();
  if (q.evm) params.set('evm', q.evm);
  if (q.hedera && isHederaAccountId(q.hedera)) params.set('hedera', q.hedera.trim());
  const s = params.toString();
  return s ? `/v1/ui/portfolio?${s}` : null;
}

export interface ChainGroup {
  chain: string;
  holdings: UiHolding[];
  /** Sum of priced holdings; null when none of them is priced. */
  subtotalUsd: number | null;
}

/** Group holdings by chain, keeping the API's order of first appearance; error-only chains get an empty group. */
export function groupByChain(p: Pick<UiPortfolio, 'holdings' | 'errors'>): ChainGroup[] {
  const map = new Map<string, UiHolding[]>();
  for (const h of p.holdings) map.set(h.chain, [...(map.get(h.chain) ?? []), h]);
  for (const e of p.errors) if (!map.has(e.chain)) map.set(e.chain, []);
  return [...map].map(([chain, holdings]) => {
    const priced = holdings.filter((h) => h.valueUsd != null);
    return {
      chain,
      holdings,
      subtotalUsd: priced.length ? priced.reduce((s, h) => s + (h.valueUsd ?? 0), 0) : null,
    };
  });
}

export function formatUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Trim a decimal string to at most `max` fraction digits without float rounding. */
export function formatAmount(amount: string, max = 6): string {
  const [int = '', frac = ''] = amount.split('.');
  const f = frac.slice(0, max).replace(/0+$/, '');
  return f ? `${int}.${f}` : int;
}

export async function fetchPortfolio(
  baseUrl: string | undefined,
  q: PortfolioQuery,
  fetchImpl: typeof fetch = fetch,
): Promise<UiPortfolio> {
  if (!baseUrl) throw new Error('NEXT_PUBLIC_AGENT_API_URL is not set');
  const path = portfolioPath(q);
  if (!path) throw new Error('Connect a wallet or enter a Hedera account id');
  const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`);
  if (!res.ok) throw new Error(`Portfolio API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as UiPortfolio;
}
