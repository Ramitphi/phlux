// Onboard with a real vault (WP-44). Pure helpers, no React.
// Contract: GET /v1/accounts/:owner (WP-36). The ENS name is registered by POST /v1/accounts (WP-43).
import type { Address } from 'viem';
import { VAULT_CHAINS, getChain, type ChainKey } from '@phlux/config';
import type { Account } from './buy';
import { EVM_CHAINS, buildDryRunBody, type DryRunRequest, type EvmChainKey } from './onboard';

/** Owner on Ethereum (coin type 60, no vault there); the vault on every vault chain once it exists. */
export function agentAddresses(
  owner: Address,
  vault: Address | null,
): Record<EvmChainKey, Address> {
  return Object.fromEntries(
    EVM_CHAINS.map((c) => [c, c !== 'ethereum' && vault ? vault : owner]),
  ) as Record<EvmChainKey, Address>;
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
