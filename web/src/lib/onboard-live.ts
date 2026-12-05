// Onboard with a real vault + live ENS registration (WP-44). Pure helpers, no React.
// Contracts: GET /v1/accounts/:owner (WP-36) and POST /v1/agents dryRun:false + OwnerAuth (WP-43).
import { getAddress, type Address, type Hex } from 'viem';
import { VAULT_CHAINS, getChain, type ChainKey } from '@phlux/config';
import type { Account, OwnerAuth } from './buy';
import { randomNonce } from './buy';
import { EVM_CHAINS, buildDryRunBody, type DryRunRequest, type EvmChainKey } from './onboard';
import { AgentApiError, agentFetch } from './policy';

/** Owner on Ethereum (coin type 60, no vault there); the vault on every vault chain once it exists. */
export function agentAddresses(
  owner: Address,
  vault: Address | null,
): Record<EvmChainKey, Address> {
  return Object.fromEntries(
    EVM_CHAINS.map((c) => [c, c !== 'ethereum' && vault ? vault : owner]),
  ) as Record<EvmChainKey, Address>;
}

export interface VaultRow {
  chain: ChainKey;
  name: string;
  deployed: boolean;
  href: string | null;
}

/** One row per vault chain: deployed ✓ / "not created", with an explorer link to the vault. */
export function vaultRows(acct: Pick<Account, 'vault' | 'deployed'> | undefined): VaultRow[] {
  return VAULT_CHAINS.map((chain) => {
    const c = getChain(chain);
    return {
      chain,
      name: c.name,
      deployed: acct?.deployed[chain] === true,
      href: acct?.vault ? `${c.explorerUrl}/address/${acct.vault}` : null,
    };
  });
}

/**
 * The OwnerAuth message for `action: register` (agent/src/accounts/auth.ts `authMessage`, lines
 * joined by \n). Built here because buy.ts `ownerAuthMessage` only types open|intent.
 */
export function registerAuthMessage(owner: string, timestamp: string, nonce = randomNonce()) {
  return [
    'Phlux account',
    'action: register',
    `owner: ${getAddress(owner)}`,
    `timestamp: ${timestamp}`,
    `nonce: ${nonce}`,
  ].join('\n');
}

export interface RegisterRequest {
  handle: string;
  owner: Address;
  dryRun: false;
  addresses: Record<EvmChainKey, Address>;
  hederaAccountId?: string;
  auth: OwnerAuth;
}

export function buildRegisterBody(a: {
  handle: string;
  owner: Address;
  vault: Address | null;
  auth: OwnerAuth;
  hederaAccountId?: string;
}): RegisterRequest {
  return {
    handle: a.handle,
    owner: a.owner,
    dryRun: false,
    addresses: agentAddresses(a.owner, a.vault),
    ...(a.hederaAccountId ? { hederaAccountId: a.hederaAccountId } : {}),
    auth: a.auth,
  };
}

export interface RegisterResult {
  status: 'sent';
  txHash: Hex;
  txUrl: string;
  name: string;
  ensUrl: string;
}

/** Plain-words copy for a failed live registration. */
export function registerErrorCopy(status: number, code: string, message?: string): string {
  if (code === 'unreachable' || status === 0)
    return 'Cannot reach the Phlux agent API. Check your connection and try again.';
  if (code === 'live_off' || code === 'live_disabled')
    return 'Live ENS registration is switched off by the operator. The preview above is a dry run.';
  if (code === 'name_taken' || status === 409)
    return 'Someone already registered that name. Pick another handle.';
  if (status === 429) return 'Too many registrations right now. Wait a minute and try again.';
  if (code === 'expired') return 'Your signature expired (older than 5 minutes). Sign again.';
  if (code === 'replayed') return 'That signature was already used. Sign again.';
  if (status === 401)
    return 'The agent did not accept your wallet signature. Sign again with the connected wallet.';
  if (status === 403) return message ?? 'The agent refused to register this name.';
  return message ?? `Registration failed (agent API ${status}).`;
}

/** POST /v1/agents dryRun:false. Errors become AgentApiError with registerErrorCopy as message. */
export async function registerAgent(
  base: string,
  body: RegisterRequest,
  fetchImpl?: typeof fetch,
): Promise<RegisterResult> {
  let res: Response;
  try {
    res = await agentFetch(
      `${base}/v1/agents`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      },
      fetchImpl,
    );
  } catch (e) {
    if (e instanceof AgentApiError)
      throw new AgentApiError(0, e.code, registerErrorCopy(0, e.code));
    throw e;
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `http_${res.status}`;
    const msg = typeof json.message === 'string' ? json.message : undefined;
    throw new AgentApiError(res.status, code, registerErrorCopy(res.status, code, msg));
  }
  if (json.status !== 'sent' || typeof json.txHash !== 'string')
    throw new AgentApiError(res.status, 'bad_shape', 'Unexpected response from the agent.');
  return json as unknown as RegisterResult;
}

/** Etherscan link: the agent's txUrl, else built from the hash. */
export const registerTxLink = (r: Pick<RegisterResult, 'txHash' | 'txUrl'>) =>
  r.txUrl || `${getChain('ethereum').explorerUrl}/tx/${r.txHash}`;

export type RegisterStep = 'hidden' | 'ready' | 'signing' | 'sending' | 'done' | 'error';

/** Which state the register button is in. */
export function registerStep(a: {
  liveOn: boolean;
  previewed: boolean;
  phase: 'idle' | 'signing' | 'sending';
  result: RegisterResult | null;
  error: string | null;
}): RegisterStep {
  if (a.result) return 'done';
  if (!a.liveOn || !a.previewed) return 'hidden';
  if (a.phase !== 'idle') return a.phase;
  return a.error ? 'error' : 'ready';
}

/** The dry-run preview body with the vault on the vault chains (Ethereum stays the owner). */
export function buildVaultDryRunBody(
  handle: string,
  owner: Address,
  vault: Address | null,
  hederaAccountId?: string,
): DryRunRequest {
  return {
    ...buildDryRunBody(handle, owner, hederaAccountId),
    addresses: agentAddresses(owner, vault),
  };
}
