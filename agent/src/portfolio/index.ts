// Portfolio reader (WP-34): EVM (Ethereum, Base, Robinhood) + Hedera balances, priced per request.
import { CHAIN_KEYS, getChain, type ChainKey } from '@phlux/config';
import type { Address } from 'viem';
import { referencePrice } from '../reference/crosscheck';
import { loadReferenceSources } from '../registry';
import { withTimeout } from '../pipeline';
import type { ReferenceSource } from '../types.local';
import type { HederaNetwork } from '../hedera/hcs/mirror';
import { defaultEvmReader, readEvmHoldings, type EvmReader } from './evm';
import { readHederaHoldings } from './hedera';
import type { Holding, Portfolio, RawHolding } from './types';

export type { Holding, Portfolio } from './types';

export const DEFAULT_HBAR_USD = 0.048;
export const CHAIN_TIMEOUT_MS = 6_000;

export interface PortfolioDeps {
  evmReader?: (chain: ChainKey) => EvmReader;
  references?: () => Promise<ReferenceSource[]>;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  timeoutMs?: number;
}

/** EVM chains to scan: tradeable EVM chains in config (Ethereum, Base, Robinhood). */
export const evmChains = (): ChainKey[] =>
  CHAIN_KEYS.filter((c) => getChain(c).kind === 'evm' && getChain(c).tradeable);

const errMsg = (e: unknown) =>
  e instanceof Error
    ? ((e as { shortMessage?: string }).shortMessage ?? e.message).split('\n')[0]!
    : String(e);

/**
 * Prices keyed by priceKey, cached for this request. 'USD' = 1, 'HBAR' from env, anything else
 * (stocks, and ETH if a feed is ever configured) via the pipeline's reference sources. null = unknown.
 */
export function createPricer(deps: PortfolioDeps, env: Record<string, string | undefined>) {
  const cache = new Map<string, Promise<number | null>>();
  let sources: Promise<ReferenceSource[]> | undefined;
  const hbar = Number(env.X402_HBAR_USD);
  const lookup = async (key: string): Promise<number | null> => {
    if (key === 'USD') return 1;
    if (key === 'HBAR') return Number.isFinite(hbar) && hbar > 0 ? hbar : DEFAULT_HBAR_USD;
    sources ??= (deps.references ?? (() => loadReferenceSources()))();
    const ref = await referencePrice(key, await sources);
    return ref?.price ?? null;
  };
  return (key: string, timeoutMs: number): Promise<number | null> => {
    if (!cache.has(key))
      cache.set(
        key,
        withTimeout(lookup(key), timeoutMs, `price ${key}`).catch(() => null),
      );
    return cache.get(key)!;
  };
}

export async function readPortfolio(
  owners: { evm?: Address; hedera?: string },
  deps: PortfolioDeps = {},
): Promise<Portfolio> {
  const env = deps.env ?? process.env;
  const timeoutMs = deps.timeoutMs ?? CHAIN_TIMEOUT_MS;
  const network: HederaNetwork = env.HEDERA_NETWORK?.trim() === 'testnet' ? 'testnet' : 'mainnet';
  const jobs: { chain: ChainKey; run: (signal: AbortSignal) => Promise<RawHolding[]> }[] = [];
  if (owners.evm) {
    const owner = owners.evm;
    for (const chain of evmChains()) {
      const reader = (deps.evmReader ?? ((c) => defaultEvmReader(c, env)))(chain);
      jobs.push({ chain, run: () => readEvmHoldings(chain, owner, reader) });
    }
  }
  if (owners.hedera) {
    const account = owners.hedera;
    jobs.push({
      chain: 'hedera',
      run: (signal) => readHederaHoldings(account, { network, fetch: deps.fetch, signal }),
    });
  }

  const errors: Portfolio['errors'] = [];
  const settled = await Promise.all(
    jobs.map(async (j) => {
      const ctl = new AbortController();
      try {
        return await withTimeout(j.run(ctl.signal), timeoutMs, j.chain);
      } catch (e) {
        ctl.abort();
        errors.push({ chain: j.chain, error: errMsg(e) });
        return [];
      }
    }),
  );

  const price = createPricer(deps, env);
  const holdings: Holding[] = await Promise.all(
    settled.flat().map(async ({ priceKey, ...h }) => {
      const px = priceKey ? await price(priceKey, timeoutMs) : null;
      const value = px === null ? null : Number(h.amount) * px;
      return { ...h, valueUsd: value !== null && Number.isFinite(value) ? value : null };
    }),
  );
  const totalUsd = holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0);
  return { totalUsd, holdings, errors, pricedAt: (deps.now?.() ?? new Date()).toISOString() };
}
