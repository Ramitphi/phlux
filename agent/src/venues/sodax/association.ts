// Mirror-node check that an account can receive an HTS token from a SODAX fill.
// Auto-association slots are not enough (delivery gas cannot pay for them; spike §Conditions 2).
import { MIRROR_URL } from './data';

export type AssociationStatus =
  | { ready: true; balance: string }
  | {
      ready: false;
      reason:
        | 'account_missing'
        | 'not_associated'
        | 'auto_association_only'
        | 'frozen'
        | 'kyc_not_granted';
    };

interface MirrorRel {
  token_id: string;
  balance: number | string;
  automatic_association: boolean;
  freeze_status?: string;
  kyc_status?: string;
}

const getMirror = async (path: string) =>
  fetch(`${MIRROR_URL}${path}`, { signal: AbortSignal.timeout(15_000) });

export async function checkAssociation(
  accountId: string,
  tokenId: string,
): Promise<AssociationStatus> {
  const res = await getMirror(`/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`);
  if (res.status === 404) return { ready: false, reason: 'account_missing' };
  if (!res.ok) throw new Error(`mirror ${accountId}/tokens -> ${res.status}`);
  const { tokens } = (await res.json()) as { tokens: MirrorRel[] };
  const rel = tokens.find((t) => t.token_id === tokenId);
  if (!rel) return { ready: false, reason: 'not_associated' };
  if (rel.automatic_association) return { ready: false, reason: 'auto_association_only' };
  if (rel.freeze_status === 'FROZEN') return { ready: false, reason: 'frozen' };
  if (rel.kyc_status === 'REVOKED') return { ready: false, reason: 'kyc_not_granted' };
  return { ready: true, balance: String(rel.balance) };
}

/** Account id → the EVM address SODAX must deliver to (ECDSA alias if present, else long-zero). */
export async function evmAddressOf(accountId: string): Promise<`0x${string}`> {
  const res = await getMirror(`/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`mirror account ${accountId} -> ${res.status}`);
  const { evm_address } = (await res.json()) as { evm_address: `0x${string}` };
  return evm_address;
}
