// EVM balances via one viem multicall per chain: native ETH + the chain's cash token + every stock token.
import { createPublicClient, erc20Abi, fallback, formatUnits, http, type Address } from 'viem';
import * as viemChains from 'viem/chains';
import {
  ASSETS,
  getChain,
  rpcUrlsFor,
  tokensFor,
  type ChainKey,
  type TokenRef,
} from '@phlux/config';
import type { RawHolding } from './types';

/** The calls we make; lets tests pass a mock client. */
export interface EvmReader {
  getBalance(args: { address: Address }): Promise<bigint>;
  multicall(args: {
    contracts: {
      address: Address;
      abi: typeof erc20Abi;
      functionName: 'balanceOf';
      args: [Address];
    }[];
    allowFailure: true;
  }): Promise<({ status: 'success'; result: bigint } | { status: 'failure'; error: Error })[]>;
}

/** Viem's own chain definition (it carries the Multicall3 deployment address) by chain id. */
const viemChain = (id: number) =>
  Object.values(viemChains).find(
    (c) => typeof c === 'object' && c !== null && 'id' in c && c.id === id,
  );

export function defaultEvmReader(
  chain: ChainKey,
  env: Record<string, string | undefined>,
): EvmReader {
  const cfg = getChain(chain);
  return createPublicClient({
    chain: viemChain(cfg.chainId!) as viemChains.Chain | undefined,
    transport: fallback(rpcUrlsFor(chain, env).map((u) => http(u))),
  }) as unknown as EvmReader;
}

interface Tracked {
  ref: TokenRef;
  kind: 'cash' | 'stock';
  priceKey: string;
}

/** Cash token + every configured stock token on `chain`. */
export function trackedTokens(chain: ChainKey): Tracked[] {
  const cash = getChain(chain).cash;
  const out: Tracked[] = cash ? [{ ref: cash, kind: 'cash', priceKey: 'USD' }] : [];
  for (const a of ASSETS) {
    for (const t of tokensFor(a.symbol, chain))
      out.push({ ref: t, kind: 'stock', priceKey: t.asset });
  }
  return out;
}

export async function readEvmHoldings(
  chain: ChainKey,
  owner: Address,
  reader: EvmReader,
): Promise<RawHolding[]> {
  const cfg = getChain(chain);
  const tokens = trackedTokens(chain);
  const [native, results] = await Promise.all([
    reader.getBalance({ address: owner }),
    reader.multicall({
      contracts: tokens.map((t) => ({
        address: t.ref.address as Address,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [owner] as [Address],
      })),
      allowFailure: true,
    }),
  ]);
  const out: RawHolding[] = [];
  if (native > 0n) {
    out.push({
      chain,
      symbol: cfg.nativeSymbol,
      kind: 'native',
      amount: formatUnits(native, 18),
      token: 'native',
      explorerUrl: `${cfg.explorerUrl}/address/${owner}`,
      priceKey: cfg.nativeSymbol,
    });
  }
  results.forEach((r, i) => {
    const t = tokens[i]!;
    if (r.status !== 'success' || r.result === 0n) return;
    out.push({
      chain,
      symbol: t.ref.symbol,
      kind: t.kind,
      amount: formatUnits(r.result, t.ref.decimals),
      token: t.ref.address,
      explorerUrl: `${cfg.explorerUrl}/token/${t.ref.address}?a=${owner}`,
      priceKey: t.priceKey,
    });
  });
  return out;
}
