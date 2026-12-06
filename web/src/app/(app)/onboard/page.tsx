'use client';

// "Your account" (WP-44): read-only. Vault address + per-chain status and the ENS name from
// GET /v1/accounts/:owner. The first one-click Buy on the Invest page sets everything up.
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useAccount } from 'wagmi';
import { WalletButton } from '@/components/WalletButton';
import { buyApi } from '@/lib/buy';
import { ensAppLink } from '@/lib/onboard';
import { hasVault, vaultRows } from '@/lib/onboard-live';

function Row(p: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-rule py-2 text-sm">
      <span className="text-muted">{p.label}</span>
      {p.children}
    </div>
  );
}

export default function AccountPage() {
  const { address, isConnected } = useAccount();
  // Same query key as before (BuyPanel used it), so the cached account is shared.
  const acct = useQuery({
    queryKey: ['phlux-account', address],
    queryFn: () => buyApi.account(address!),
    enabled: !!address,
  });
  const a = acct.data;

  return (
    <section className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Your account</h1>
        <p className="mt-1 text-sm text-muted">
          One vault address on every chain and one ENS name for your vault, managed by the Phlux
          agent.
        </p>
      </div>

      <div className="border border-line bg-panel p-5">
        {!isConnected || !address ? (
          <div className="space-y-3">
            <p className="text-sm text-muted">Connect your wallet to see your account.</p>
            <WalletButton />
          </div>
        ) : acct.isLoading ? (
          <p className="text-sm text-muted">Loading your account…</p>
        ) : acct.error ? (
          <p className="border border-reject bg-reject/10 p-3 text-sm text-reject">
            Could not load your account: {(acct.error as Error).message}
          </p>
        ) : (
          <div>
            <Row label="Wallet">
              <span className="truncate font-mono text-xs">{address}</span>
            </Row>
            <Row label="Vault (all chains)">
              <span className="truncate font-mono text-xs">{a?.vault ?? '—'}</span>
            </Row>
            {vaultRows(a).map((r) => (
              <Row key={r.chain} label={r.name}>
                <span className="flex items-center gap-3 text-xs">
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
              </Row>
            ))}
            <Row label="Vault name">
              {a?.ens ? (
                <a
                  href={ensAppLink(a.ens)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs text-brand hover:underline"
                >
                  {a.ens} ↗
                </a>
              ) : (
                <span className="text-xs text-muted">none yet</span>
              )}
            </Row>
          </div>
        )}
      </div>

      {isConnected && !acct.isLoading && !acct.error && (!hasVault(a) || !a?.ens) && (
        <p className="border border-line p-3 text-sm text-muted">
          Nothing to set up by hand: your first{' '}
          <Link href="/invest" className="text-brand hover:underline">
            Buy
          </Link>{' '}
          creates the vault, names your vault and funds it, with one signature.
        </p>
      )}
    </section>
  );
}
