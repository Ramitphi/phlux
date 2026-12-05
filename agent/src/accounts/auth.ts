// Two auth adapters, one owner: an EIP-191 OwnerAuth signature (web) or the x402 payer (agents).
// Both resolve to the EVM address that owns the PhluxVault.
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from 'viem';
import { MIRROR_URLS, type HederaNetwork } from '../hedera/hcs/mirror';

/** EIP-191 signature by `owner` over `message` (same shape as web/src/lib/api.ts `OwnerAuth`). */
export interface OwnerAuth {
  owner: Address;
  message: string;
  signature: Hex;
}

/** `register`: live ENS registration of `<handle>.phluxtrade.eth` (POST /v1/agents). */
export type AccountAction = 'open' | 'intent' | 'register';
export type Auth =
  | { kind: 'owner'; auth: OwnerAuth }
  | {
      kind: 'x402';
      payer: string;
      /** CAIP-2 network the payment was made on (`eip155:8453`, `hedera:mainnet`), if known. */
      network?: string;
      owner?: OwnerAuth;
    };

export const AUTH_MAX_AGE_MS = 5 * 60_000;

export class AuthError extends Error {
  constructor(
    readonly code:
      | 'bad_message'
      | 'expired'
      | 'replayed'
      | 'bad_signature'
      | 'no_evm_alias'
      | 'payer_mismatch'
      | 'mirror_unavailable',
    message: string,
    readonly status: 401 | 403 | 502 = 401,
  ) {
    super(message);
  }
}

/**
 * The fixed message a wallet signs. Lines, in order:
 *   Phlux account
 *   action: open|intent|register
 *   owner: 0x…
 *   timestamp: <ISO 8601>
 *   nonce: <8-64 chars of [A-Za-z0-9]>
 */
export function authMessage(a: {
  action: AccountAction;
  owner: Address;
  timestamp: string;
  nonce: string;
}) {
  return `Phlux account\naction: ${a.action}\nowner: ${getAddress(a.owner)}\ntimestamp: ${a.timestamp}\nnonce: ${a.nonce}`;
}

const MESSAGE_RE =
  /^Phlux account\naction: (open|intent|register)\nowner: (0x[0-9a-fA-F]{40})\ntimestamp: (\S+)\nnonce: ([A-Za-z0-9]{8,64})$/;

/** Remembers used nonces until they expire. In-memory: per instance (fine for 5-min validity). */
export class NonceStore {
  private seen = new Map<string, number>();
  use(key: string, expiresAt: number, now: number): boolean {
    for (const [k, t] of this.seen) if (t < now) this.seen.delete(k);
    if (this.seen.has(key)) return false;
    this.seen.set(key, expiresAt);
    return true;
  }
}

/** Verifies an OwnerAuth for `action`; returns the checksummed owner. Consumes the nonce. */
export async function verifyOwnerAuth(
  auth: OwnerAuth,
  action: AccountAction,
  opts: { nonces: NonceStore; now?: number },
): Promise<Address> {
  const now = opts.now ?? Date.now();
  const m = MESSAGE_RE.exec(auth.message);
  if (!m) throw new AuthError('bad_message', 'message does not match the Phlux account format');
  const [, act, owner, ts, nonce] = m;
  if (act !== action)
    throw new AuthError('bad_message', `message is for action "${act}", not "${action}"`);
  if (owner!.toLowerCase() !== auth.owner.toLowerCase())
    throw new AuthError('bad_message', 'message owner differs from auth.owner');
  const t = Date.parse(ts!);
  if (!Number.isFinite(t) || Math.abs(now - t) > AUTH_MAX_AGE_MS)
    throw new AuthError('expired', 'signature timestamp is missing or older than 5 minutes');
  const ok = await verifyMessage({
    address: auth.owner,
    message: auth.message,
    signature: auth.signature,
  }).catch(() => false);
  if (!ok) throw new AuthError('bad_signature', 'signature does not recover to auth.owner');
  if (!opts.nonces.use(`${owner!.toLowerCase()}:${nonce}`, t + AUTH_MAX_AGE_MS, now))
    throw new AuthError('replayed', 'nonce already used');
  return getAddress(auth.owner);
}

/** Hedera account `0.0.x` → its EVM alias (ECDSA accounts), or null (ED25519 / long-zero only). */
export type EvmAliasLookup = (accountId: string) => Promise<Address | null>;

export function mirrorEvmAlias(
  network: HederaNetwork = (process.env.HEDERA_NETWORK as HederaNetwork) || 'mainnet',
  fetchImpl: typeof fetch = fetch,
): EvmAliasLookup {
  return async (accountId) => {
    const res = await fetchImpl(`${MIRROR_URLS[network]}/api/v1/accounts/${accountId}`).catch(
      () => null,
    );
    if (!res?.ok)
      throw new AuthError('mirror_unavailable', `mirror lookup for ${accountId} failed`, 502);
    const body = (await res.json()) as { evm_address?: string | null };
    const evm = body.evm_address;
    // Long-zero addresses (0x000…<num>) are the account number, not a key-derived alias.
    if (!evm || !isAddress(evm) || /^0x0{24}/i.test(evm)) return null;
    return getAddress(evm);
  };
}

export interface ResolveDeps {
  nonces: NonceStore;
  evmAlias: EvmAliasLookup;
  now?: number;
}

/** The payer's EVM address: itself on `eip155:*`, the mirror alias on `hedera:*`, else null. */
export async function payerEvmAddress(
  payer: string,
  network: string | undefined,
  evmAlias: EvmAliasLookup,
): Promise<Address | null> {
  const family = network?.split(':')[0] ?? (isAddress(payer) ? 'eip155' : 'hedera');
  if (family === 'eip155') return isAddress(payer) ? getAddress(payer) : null;
  if (family === 'hedera') return /^0\.0\.\d+$/.test(payer) ? evmAlias(payer) : null;
  return null;
}

/**
 * Owner for a request. x402 on an EVM rail (`eip155:*`, the primary path): the payer address IS the
 * owner. On Hedera: the payer's mirror `evm_address` alias (the same key controls that address on
 * every EVM chain). Any other rail, or no alias: the body must carry an OwnerAuth naming the owner.
 */
export async function resolveOwner(
  auth: Auth,
  action: AccountAction,
  deps: ResolveDeps,
): Promise<Address> {
  if (auth.kind === 'owner') return verifyOwnerAuth(auth.auth, action, deps);
  const payer = auth.payer;
  const alias = await payerEvmAddress(payer, auth.network, deps.evmAlias);
  if (auth.owner) {
    const owner = await verifyOwnerAuth(auth.owner, action, deps);
    if (alias && alias !== owner)
      throw new AuthError('payer_mismatch', `payer ${payer} is ${alias}, not ${owner}`, 403);
    return owner;
  }
  if (!alias)
    throw new AuthError(
      'no_evm_alias',
      `payer ${payer} has no EVM address (ED25519 key or unknown rail): send "auth" with an owner signature`,
    );
  return alias;
}
