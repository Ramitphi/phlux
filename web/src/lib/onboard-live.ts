// Read-only "Your account" view (WP-44). Pure helpers, no React.
// Contract: GET /v1/accounts/:owner (WP-36). The first one-click Buy creates the vault and ENS name.
import { VAULT_CHAINS, getChain, type ChainKey } from '@phlux/config';
import type { Account } from './buy';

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

/** True once the vault exists on at least one chain. */
export const hasVault = (acct: Pick<Account, 'deployed'> | undefined) =>
  !!acct && Object.values(acct.deployed).some(Boolean);
