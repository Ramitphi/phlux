'use client';

// Onboard "Your vault" (WP-44): vault address + per-chain status from GET /v1/accounts/:owner, and
// "Create my vault on Base" reusing BuyPanel's flow (OwnerAuth open → POST /v1/accounts → wallet tx).
// The chosen handle rides along in that one call; the agent registers the ENS name when live.
import { useState } from 'react';
import {
  useAccount,
  usePublicClient,
  useSendTransaction,
  useSignMessage,
  useSwitchChain,
} from 'wagmi';
import { getAddress, isAddress, type Address } from 'viem';
import { getChain, type ChainKey } from '@phlux/config';
import {
  buyApi,
  createVaultTx,
  ownerAuthMessage,
  pickOpenTx,
  randomNonce,
  pickEns,
  type Account,
  type EnsResult,
} from '@/lib/buy';
import { ensFor } from '@/lib/ens';
import { OnboardEnsResult } from '@/components/OnboardEnsResult';
import { vaultRows } from '@/lib/onboard-live';

const CREATE_CHAIN: ChainKey = 'base';
// Fallback only (same as BuyPanel): the agent key written into a vault the owner creates directly.
const AGENT_ENV = process.env.NEXT_PUBLIC_PHLUX_AGENT_ADDRESS ?? '';

const walletErr = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string };
  return x.shortMessage ?? x.message ?? String(e);
};

export function OnboardVault(p: {
  owner: Address;
  /** A valid, available handle to register with the vault, or '' for none. */
  handle: string;
  account: Account | undefined;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<unknown>;
}) {
  const { chainId: walletChain } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { signMessageAsync } = useSignMessage();
  const chainId = getChain(CREATE_CHAIN).chainId!;
  const pub = usePublicClient({ chainId });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ens, setEns] = useState<EnsResult | null>(null);

  const rows = vaultRows(p.account);
  const onBase = p.account?.deployed[CREATE_CHAIN] === true;

  async function create() {
    setErr(null);
    try {
      const owner = getAddress(p.owner);
      setBusy('Sign in your wallet…');
      const message = ownerAuthMessage({
        action: 'open',
        owner,
        timestamp: new Date().toISOString(),
        nonce: randomNonce(),
      });
      const auth = { owner, message, signature: await signMessageAsync({ message }) };
      setBusy('Asking the agent…');
      const res = await buyApi.open(auth, [CREATE_CHAIN], p.handle || undefined);
      setEns(pickEns(res));
      const plan = (res as { vaults?: { chain: string; status?: string }[] }).vaults?.find(
        (v) => v.chain === CREATE_CHAIN,
      );
      if (plan?.status !== 'exists' && plan?.status !== 'sent') {
        const tx =
          pickOpenTx(res, CREATE_CHAIN) ??
          (isAddress(AGENT_ENV) ? createVaultTx(CREATE_CHAIN, owner, AGENT_ENV) : null);
        if (!tx) throw new Error('The agent returned no vault transaction to sign.');
        setBusy('Confirm the transaction in your wallet…');
        if (walletChain !== tx.chainId) await switchChainAsync({ chainId: tx.chainId });
        const hash = await sendTransactionAsync({
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : undefined,
          chainId: tx.chainId,
        });
        setBusy('Waiting for Base…');
        const receipt = await pub!.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error(`Transaction reverted (${hash})`);
      }
      await p.refetch();
    } catch (e) {
      setErr(walletErr(e));
    } finally {
      setBusy(null);
    }
  }

  if (p.loading) return <p className="text-sm text-muted">Loading your vault…</p>;
  if (p.error) return <p className="text-sm text-reject">{p.error}</p>;

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-4">
        <span className="text-muted">Vault (all chains)</span>
        <span className="truncate font-mono text-xs">{p.account?.vault ?? '—'}</span>
      </div>
      <ul className="space-y-1 text-xs">
        {rows.map((r) => (
          <li
            key={r.chain}
            className="flex items-center justify-between gap-4 border-t border-rule pt-1"
          >
            <span>{r.name}</span>
            <span className="flex items-center gap-3">
              {r.deployed ? (
                <span className="text-accent-ink">✓ created</span>
              ) : (
                <span className="text-muted">not created</span>
              )}
              {r.href && (
                <a
                  href={r.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand hover:underline"
                >
                  explorer ↗
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
      {!onBase && (
        <button
          onClick={create}
          disabled={!!busy}
          className="w-full border border-line bg-accent py-2 font-semibold text-ink disabled:opacity-40"
        >
          {busy ??
            (p.handle
              ? `Create my vault on Base as ${ensFor(p.handle)}`
              : 'Create my vault on Base')}
        </button>
      )}
      {ens && <OnboardEnsResult ens={ens} />}
      {err && <p className="text-xs text-reject">{err}</p>}
    </div>
  );
}
