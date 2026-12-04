// Shared helpers for the WP-05 spike. Read-only HTTP only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Sources: https://docs.sodax.com/developers/http-api/swaps · https://docs.sodax.com/developers/http-api/oracle
export const SODAX_SWAPS = 'https://api.sodax.com/v1/swaps';
export const SODAX_ORACLE = 'https://api.sodax.com/v1/intent/oracle';
// Source: https://docs.hedera.com/hedera/sdks-and-apis/rest-api
export const MIRROR = 'https://mainnet-public.mirrornode.hedera.com/api/v1';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');

export async function getJson<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${url} -> ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

export const postJson = <T = any>(url: string, body: unknown) =>
  getJson<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function writeOut(name: string, data: unknown) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, name), JSON.stringify(data, null, 2) + '\n');
  console.log(`wrote out/${name}`);
}

/** HTS long-zero EVM address -> 0.0.N token id. */
export const evmToHederaId = (addr: string) => `0.0.${BigInt(addr)}`;

export type SodaxToken = {
  symbol: string; name: string; decimals: number; address: string;
  chainKey: string; hubAsset: string; vault: string; isRwa?: boolean;
};

export async function sodaxTokens(chainKey: string): Promise<SodaxToken[]> {
  return getJson<SodaxToken[]>(`${SODAX_SWAPS}/tokens/${chainKey}`);
}

export const bySymbol = (tokens: SodaxToken[], symbol: string) => {
  const t = tokens.find((x) => x.symbol === symbol);
  if (!t) throw new Error(`${symbol} not in SODAX token list`);
  return t;
};
