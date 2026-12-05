// Onboard helpers for the ENS agent API (WP-20): availability check + dry-run preview.
// Types mirror agent/src/api/agents (defined locally; web must not import agent/).
import { VAULT_CHAINS } from '@phlux/config';
import { ensFor } from './ens';
import { AgentApiError, agentFetch, toApiError } from './policy';

/** Mirrors agent/src/ens/records.ts: Ethereum (ENS coin type 60, no vault) + the vault chains. */
export const EVM_CHAINS = ['ethereum', ...VAULT_CHAINS] as const;
export type EvmChainKey = (typeof EVM_CHAINS)[number];
type Hex = `0x${string}`;

export const HEDERA_ACCOUNT_KEY = 'phlux.hederaAccount';
export const ENS_APP_URL = 'https://app.ens.domains';

export interface AgentRecords {
  addresses: Partial<Record<EvmChainKey, Hex>>;
  texts: Record<string, string>;
}

export interface DryRunRequest {
  handle: string;
  owner: Hex;
  dryRun: true;
  addresses: Record<EvmChainKey, Hex>;
  hederaAccountId?: string;
}

export interface DryRunResult {
  name: string;
  resolver: Hex;
  to: Hex;
  data: Hex;
  calls: number;
  live: boolean;
  records: AgentRecords;
}

export type Availability = 'available' | 'taken';

const isHederaId = (s: string) => /^\d+\.\d+\.\d+$/.test(s);

/** Hedera account id saved by the Hedera step, if it looks valid. */
export function readHederaAccount(
  storage: Pick<Storage, 'getItem'> | undefined,
): string | undefined {
  try {
    const v = storage?.getItem(HEDERA_ACCOUNT_KEY)?.trim();
    return v && isHederaId(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Dry-run body: owner's address on every EVM chain until the vault exists. */
export function buildDryRunBody(
  handle: string,
  owner: Hex,
  hederaAccountId?: string,
): DryRunRequest {
  const addresses = Object.fromEntries(EVM_CHAINS.map((c) => [c, owner])) as Record<
    EvmChainKey,
    Hex
  >;
  return {
    handle,
    owner,
    dryRun: true,
    addresses,
    ...(hederaAccountId ? { hederaAccountId } : {}),
  };
}

/** GET /v1/agents/:name — 404 means nobody holds the name yet. */
export async function checkAvailability(
  base: string,
  handle: string,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<Availability> {
  const url = `${base}/v1/agents/${encodeURIComponent(ensFor(handle))}`;
  const res = await agentFetch(url, { signal: opts.signal }, opts.fetchImpl);
  if (res.status === 404) return 'available';
  if (res.ok) return 'taken';
  throw await toApiError(res);
}

export async function previewAgent(
  base: string,
  body: DryRunRequest,
  fetchImpl?: typeof fetch,
): Promise<DryRunResult> {
  const res = await agentFetch(
    `${base}/v1/agents`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    fetchImpl,
  );
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as DryRunResult;
}

/** Human message for the API's error codes. */
export function explainError(e: unknown): string {
  if (!(e instanceof AgentApiError)) return e instanceof Error ? e.message : String(e);
  switch (e.code) {
    case 'name_taken':
      return 'That name is already taken. Try another handle.';
    case 'live_disabled':
      return 'Live ENS registration is switched off by the operator.';
    case 'invalid_body':
      return 'The API rejected the request (invalid handle or address).';
    case 'unreachable':
      return 'Cannot reach the Phlux agent API. Check your connection and try again.';
    default:
      return e.message;
  }
}

export const ensAppLink = (name: string) => `${ENS_APP_URL}/${encodeURIComponent(name)}`;

export interface RecordRow {
  kind: 'address' | 'text';
  key: string;
  value: string;
}

/** Flatten records into rows for display: addresses (chain order), then text keys. */
export function recordRows(r: AgentRecords): RecordRow[] {
  const addrs = EVM_CHAINS.filter((c) => r.addresses[c]).map((c) => ({
    kind: 'address' as const,
    key: c,
    value: r.addresses[c] as string,
  }));
  const texts = Object.entries(r.texts).map(([key, value]) => ({
    kind: 'text' as const,
    key,
    value,
  }));
  return [...addrs, ...texts];
}

/** Vault factory address from env, or null ("vault deployment coming soon"). */
export function vaultFactory(raw = process.env.NEXT_PUBLIC_VAULT_FACTORY): Hex | null {
  return raw && /^0x[0-9a-fA-F]{40}$/.test(raw) ? (raw as Hex) : null;
}
