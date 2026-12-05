'use client';

import { useEffect, useState } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { DemoBadge } from '@/components/DemoBadge';
import { WalletButton } from '@/components/WalletButton';
import { api, type AgentInfo } from '@/lib/api';
import { ensFor, isValidHandle } from '@/lib/ens';

const ownerMessage = (handle: string, owner: string) =>
  `Phlux: create agent ${ensFor(handle)} owned by ${owner}\nIssued: ${new Date().toISOString()}`;

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line bg-panel p-5">
      <div className="mb-3 flex items-center gap-3">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs border border-line ${done ? 'bg-accent text-ink' : 'text-muted'}`}
        >
          {done ? '✓' : n}
        </span>
        <h2 className="font-medium">{title}</h2>
      </div>
      {children}
    </div>
  );
}

export default function OnboardPage() {
  const { address, isConnected } = useAccount();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const [handle, setHandle] = useState('');
  const [preview, setPreview] = useState<{ agent: AgentInfo; demo: boolean } | null>(null);
  const [created, setCreated] = useState<{ agent: AgentInfo; demo: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = isValidHandle(handle);

  // Debounced dry-run: predicts the ENS name and the CREATE2 vault address.
  useEffect(() => {
    setPreview(null);
    if (!address || !valid) return;
    const t = setTimeout(() => {
      api
        .createAgent({ handle, owner: address, dryRun: true })
        .then((r) => setPreview({ agent: r.data, demo: r.demo }))
        .catch((e: Error) => setError(e.message));
    }, 350);
    return () => clearTimeout(t);
  }, [handle, address, valid]);

  async function create() {
    if (!address) return;
    setError(null);
    setBusy(true);
    try {
      const message = ownerMessage(handle, address);
      const signature = await signMessageAsync({ message });
      const r = await api.createAgent({
        handle,
        owner: address,
        auth: { owner: address, message, signature },
      });
      setCreated({ agent: r.data, demo: r.demo });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Create your agent</h1>
        <p className="mt-1 text-sm text-muted">
          One agent, one vault address on every chain, one ENS name others can resolve.
        </p>
      </div>

      <Step n={1} title="Connect your wallet" done={isConnected}>
        {isConnected ? <p className="font-mono text-sm text-muted">{address}</p> : <WalletButton />}
      </Step>

      <Step n={2} title="Choose a handle" done={valid && !!preview}>
        <div className="flex items-center rounded-md border border-line bg-bg font-mono text-sm focus-within:border-muted">
          <input
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase().trim())}
            placeholder="alice"
            disabled={!isConnected || !!created}
            className="w-full bg-transparent px-3 py-2 outline-none disabled:opacity-50"
          />
          <span className="pr-3 text-muted">.phluxtrade.eth</span>
        </div>
        {handle && !valid && (
          <p className="mt-2 text-xs text-warn">
            3–32 characters: a–z, 0–9 and hyphens (not at the ends).
          </p>
        )}
        {preview && (
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-muted">Agent name</dt>
              <dd className="font-mono">{preview.agent.ens}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted">Vault (all chains)</dt>
              <dd className="truncate font-mono">{preview.agent.vaultAddress}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-muted">Chains</dt>
              <dd className="flex items-center gap-2">
                {preview.agent.chains.join(' · ')} <DemoBadge show={preview.demo} />
              </dd>
            </div>
          </dl>
        )}
      </Step>

      <Step n={3} title="Create agent" done={!!created}>
        {created ? (
          <div className="space-y-1 text-sm">
            <p>
              <span className="font-mono text-accent-ink">{created.agent.ens}</span> is live.{' '}
              <DemoBadge show={created.demo} />
            </p>
            {created.agent.hcsTopicId && (
              <p className="text-muted">Decision log (HCS): {created.agent.hcsTopicId}</p>
            )}
            <a href="/invest" className="inline-block pt-2 text-accent-ink hover:underline">
              Start investing →
            </a>
          </div>
        ) : (
          <button
            onClick={create}
            disabled={!preview || busy || signing}
            className="w-full rounded-md border border-line bg-accent font-semibold py-2 text-ink disabled:opacity-40"
          >
            {signing ? 'Sign in your wallet…' : busy ? 'Creating…' : 'Create agent'}
          </button>
        )}
        {error && <p className="mt-2 text-xs text-reject">{error}</p>}
      </Step>
    </section>
  );
}
