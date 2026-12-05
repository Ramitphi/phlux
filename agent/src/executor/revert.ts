// Revert-reason decoding for vault simulations.
import { decodeErrorResult, type Hex } from 'viem';
import { vaultAbi } from './abi';

const isHex = (x: unknown): x is Hex => typeof x === 'string' && /^0x[0-9a-fA-F]*$/.test(x);

/** Walks a viem error's `cause` chain for the raw revert data. */
export function revertData(err: unknown): Hex | undefined {
  for (let e = err as Record<string, unknown> | undefined, i = 0; e && i < 10; i++) {
    if (isHex(e.data) && e.data.length >= 10) return e.data;
    const d = e.data as Record<string, unknown> | undefined;
    if (d && isHex(d.data) && d.data.length >= 10) return d.data;
    e = e.cause as Record<string, unknown> | undefined;
  }
  return undefined;
}

const fmt = (name: string, args: readonly unknown[] = []) =>
  `${name}(${args.map((a) => String(a)).join(', ')})`;

/** Human-readable reason: vault custom errors, Error(string), Panic(uint256); inner CallFailed bytes too. */
export function decodeRevert(data: Hex | undefined, depth = 0): string | undefined {
  if (!data || data === '0x') return undefined;
  try {
    const { errorName, args } = decodeErrorResult({ abi: vaultAbi, data });
    if (errorName === 'CallFailed' && depth < 2) {
      const inner = args?.[0] as Hex;
      return `CallFailed: ${decodeRevert(inner, depth + 1) ?? (inner === '0x' ? 'empty revert' : inner)}`;
    }
    return (errorName as string) === 'Error' ? String(args?.[0]) : fmt(errorName, args ?? []);
  } catch {
    return undefined;
  }
}

export function explainError(err: unknown): string {
  const data = revertData(err);
  return (
    decodeRevert(data) ??
    data ??
    ((err as { shortMessage?: string }).shortMessage || (err as Error).message || String(err))
  );
}
