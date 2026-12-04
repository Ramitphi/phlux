// Hedera balances via the mirror node: HBAR + every associated HTS token with a non-zero balance.
import { formatUnits } from 'viem';
import { ASSETS, getChain, tokensFor } from '@phlux/config';
import { MIRROR_URLS, type HederaNetwork } from '../hedera/hcs/mirror';
import type { RawHolding } from './types';

const HBAR_DECIMALS = 8; // 1 HBAR = 10^8 tinybars

/** Token id → symbol/kind/priceKey for every Hedera token in @phlux/config. */
export function knownHederaTokens(): Map<
  string,
  { symbol: string; kind: 'cash' | 'stock'; priceKey: string }
> {
  const m = new Map<string, { symbol: string; kind: 'cash' | 'stock'; priceKey: string }>();
  const cash = getChain('hedera').cash;
  if (cash) m.set(cash.address, { symbol: cash.symbol, kind: 'cash', priceKey: 'USD' });
  for (const a of ASSETS) {
    for (const t of tokensFor(a.symbol, 'hedera'))
      m.set(t.address, { symbol: t.symbol, kind: 'stock', priceKey: t.asset });
  }
  return m;
}

/** HashScan base for the network, derived from the config explorer URL (https://hashscan.io/mainnet). */
const hashscan = (network: HederaNetwork) =>
  getChain('hedera').explorerUrl.replace(/\/[^/]+$/, `/${network}`);

export interface HederaOptions {
  network: HederaNetwork;
  mirrorUrl?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

interface MirrorToken {
  token_id: string;
  balance: number | string;
  decimals?: number | string;
}

export async function readHederaHoldings(
  account: string,
  opts: HederaOptions,
): Promise<RawHolding[]> {
  const base = opts.mirrorUrl ?? MIRROR_URLS[opts.network];
  const f = opts.fetch ?? fetch;
  const get = async (path: string) => {
    const res = await f(`${base}${path}`, {
      headers: { accept: 'application/json' },
      signal: opts.signal,
    });
    if (!res.ok) throw new Error(`mirror node ${res.status} for ${path}`);
    return (await res.json()) as Record<string, unknown>;
  };
  const [acct, toks] = await Promise.all([
    get(`/api/v1/accounts/${account}?transactions=false`),
    get(`/api/v1/accounts/${account}/tokens?limit=100`),
  ]);
  const scan = hashscan(opts.network);
  const out: RawHolding[] = [];
  const tinybars = BigInt((acct.balance as { balance?: number } | undefined)?.balance ?? 0);
  if (tinybars > 0n) {
    out.push({
      chain: 'hedera',
      symbol: 'HBAR',
      kind: 'native',
      amount: formatUnits(tinybars, HBAR_DECIMALS),
      token: 'HBAR',
      explorerUrl: `${scan}/account/${account}`,
      priceKey: 'HBAR',
    });
  }
  const known = knownHederaTokens();
  for (const t of (toks.tokens as MirrorToken[] | undefined) ?? []) {
    const bal = BigInt(t.balance ?? 0);
    if (bal === 0n) continue;
    const k = known.get(t.token_id);
    const decimals = Number(t.decimals ?? 0);
    out.push({
      chain: 'hedera',
      symbol: k?.symbol ?? t.token_id,
      kind: k?.kind ?? 'other',
      amount: formatUnits(bal, decimals),
      token: t.token_id,
      explorerUrl: `${scan}/token/${t.token_id}`,
      priceKey: k?.priceKey ?? null,
    });
  }
  return out;
}
