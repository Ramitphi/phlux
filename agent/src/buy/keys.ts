// Private keys from env, accepted with or without the 0x prefix. Never logged or returned.
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

type Env = Record<string, string | undefined>;

export type KeyInfo =
  | { configured: false; key?: undefined; address: null }
  | { configured: true; key?: undefined; address: null; error: 'invalid_key' }
  | { configured: true; key: Hex; address: Address };

/** `abc…` or `0xabc…` (64 hex chars) → a usable key and its address; a malformed key is reported, not echoed. */
export function readKey(raw: string | undefined): KeyInfo {
  const v = raw?.trim();
  if (!v) return { configured: false, address: null };
  const key = (v.startsWith('0x') || v.startsWith('0X') ? `0x${v.slice(2)}` : `0x${v}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key))
    return { configured: true, address: null, error: 'invalid_key' };
  try {
    return { configured: true, key, address: privateKeyToAccount(key).address };
  } catch {
    return { configured: true, address: null, error: 'invalid_key' };
  }
}

/** A copy of env with AGENT_PRIVATE_KEY / FACTORY_ADMIN_PRIVATE_KEY normalized to 0x form (for modules that read env). */
export function normalizedEnv(env: Env): Env {
  const out = { ...env };
  for (const name of ['AGENT_PRIVATE_KEY', 'FACTORY_ADMIN_PRIVATE_KEY'] as const) {
    const k = readKey(env[name]);
    if (k.key) out[name] = k.key;
  }
  return out;
}
