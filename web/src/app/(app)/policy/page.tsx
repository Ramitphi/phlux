'use client';

import { useEffect, useState } from 'react';
import {
  AGENT_ACTIONS,
  OWNER_ACTIONS,
  agentApiBase,
  describeLimits,
  fetchUiPolicy,
  type UiPolicy,
} from '@/lib/policy';
import { explainError, vaultFactory } from '@/lib/onboard';

const API = agentApiBase();
// No vault-read hook yet: owner buttons stay disabled until a vault exists.
const HAS_VAULT = false;

function Switch({ label, on }: { label: string; on: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-sm">
      <span>{label}</span>
      <span className={`font-mono text-xs ${on ? 'text-accent' : 'text-warn'}`}>
        {on ? 'LIVE' : 'OFF (dry run)'}
      </span>
    </div>
  );
}

export default function PolicyPage() {
  const [policy, setPolicy] = useState<UiPolicy | null>(null);
  const [error, setError] = useState<string | null>(
    API ? null : 'NEXT_PUBLIC_AGENT_API_URL is not set.',
  );

  useEffect(() => {
    if (API) fetchUiPolicy(API).then(setPolicy, (e) => setError(explainError(e)));
  }, []);

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Policy</h1>
        <p className="mt-1 text-sm text-muted">
          The limits your agent trades within. They are enforced by the vault contract, not just the
          agent.
        </p>
      </div>

      {error && (
        <p className="rounded-md border border-red-400/40 bg-red-400/10 p-3 text-sm text-red-400">
          Could not load the policy: {error}
        </p>
      )}
      {!policy && !error && <p className="text-sm text-muted">Loading policy…</p>}

      {policy && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-panel p-5">
            <h2 className="mb-3 font-medium">Default limits</h2>
            <dl className="space-y-3 text-sm">
              {describeLimits(policy.defaults).map((l) => (
                <div key={l.label}>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">{l.label}</dt>
                    <dd className="text-right font-mono">{l.value}</dd>
                  </div>
                  <p className="text-xs text-muted">{l.plain}</p>
                </div>
              ))}
            </dl>
          </div>
          <div className="space-y-3 rounded-lg border border-line bg-panel p-5">
            <h2 className="font-medium">Live switches</h2>
            <Switch label="Real orders" on={policy.live.orders} />
            <Switch label="ENS registration" on={policy.live.ensRegister} />
            <p className="text-xs text-muted">
              Switches are set by the operator. Previews are capped at ${policy.previewMaxUsd}.
            </p>
            <div className="flex justify-between text-sm">
              <span className="text-muted">Hedera network</span>
              <span className="font-mono">{policy.hederaNetwork}</span>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-lg border border-line bg-panel p-5">
          <h2 className="font-medium">Owner controls</h2>
          <p className="mb-3 text-xs text-muted">
            Only your wallet can do these.{' '}
            {HAS_VAULT
              ? ''
              : vaultFactory()
                ? 'Create your vault first.'
                : 'Vault deployment coming soon.'}
          </p>
          <ul className="space-y-2 text-sm">
            {OWNER_ACTIONS.map((a) => (
              <li key={a.fn} className="flex items-center justify-between gap-3">
                <span>
                  <span className="font-mono text-xs text-muted">{a.fn}</span>
                  <br />
                  {a.what}
                </span>
                <button
                  disabled={!HAS_VAULT}
                  title={HAS_VAULT ? undefined : 'Needs a vault'}
                  className="shrink-0 rounded-md border border-line px-3 py-1 text-xs disabled:opacity-40"
                >
                  {a.fn}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border border-line bg-panel p-5">
          <h2 className="font-medium">What the agent can do</h2>
          <p className="mb-3 text-xs text-muted">Nothing else: every other call reverts.</p>
          <ul className="space-y-2 text-sm">
            {AGENT_ACTIONS.map((a) => (
              <li key={a.fn}>
                <span className="font-mono text-xs text-muted">{a.fn}</span>
                <br />
                {a.what}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
