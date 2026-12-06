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
import Link from 'next/link';
import { agentFetch } from '@/lib/policy';
import { explainError } from '@/lib/onboard';

/** `live` from GET /v1/buy/status (agent/src/buy/status.ts): the one-click Buy gates on Base. */
type BuyLive = { vaults: boolean; ens: boolean; execute: boolean };
async function fetchBuyLive(base: string): Promise<BuyLive | null> {
  const res = await agentFetch(`${base}/v1/buy/status`).catch(() => null);
  const live = res?.ok ? ((await res.json()) as { live?: BuyLive }).live : undefined;
  return live && typeof live.execute === 'boolean' ? live : null;
}

const API = agentApiBase();

function Switch({ label, on }: { label: string; on: boolean }) {
  return (
    <div className="flex items-center justify-between border border-line px-3 py-2 text-sm">
      <span>{label}</span>
      <span
        className={`border px-2 py-0.5 font-mono text-xs ${on ? 'border-ink bg-accent text-ink' : 'border-warn bg-warn/10 text-warn'}`}
      >
        {on ? 'LIVE' : 'OFF (dry run)'}
      </span>
    </div>
  );
}

export default function PolicyPage() {
  const [policy, setPolicy] = useState<UiPolicy | null>(null);
  const [buyLive, setBuyLive] = useState<BuyLive | null>(null);
  const [error, setError] = useState<string | null>(
    API ? null : 'NEXT_PUBLIC_AGENT_API_URL is not set.',
  );

  useEffect(() => {
    if (!API) return;
    fetchUiPolicy(API).then(setPolicy, (e) => setError(explainError(e)));
    fetchBuyLive(API).then(setBuyLive);
  }, []);

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Policy</h1>
        <p className="mt-1 text-sm text-muted">
          The limits the Phlux agent trades your vault within. They are enforced by the vault contract, not just the
          agent.
        </p>
      </div>

      {error && (
        <p className=" border border-reject bg-reject/10 p-3 text-sm text-reject">
          Could not load the policy: {error}
        </p>
      )}
      {!policy && !error && <p className="text-sm text-muted">Loading policy…</p>}

      {policy && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className=" border border-line bg-panel p-5">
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
          <div className="space-y-3 border border-line bg-panel p-5">
            <h2 className="font-medium">Live switches</h2>
            {buyLive ? (
              <>
                <Switch label="Vault trades (Buy on Base)" on={buyLive.execute} />
                <Switch label="Vault creation" on={buyLive.vaults} />
                <Switch label="ENS names" on={buyLive.ens} />
              </>
            ) : (
              <p className="text-xs text-muted">Buy status unavailable from the agent.</p>
            )}
            <Switch label="Hedera orders (SODAX)" on={policy.live.orders} />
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
        <div className=" border border-line bg-panel p-5">
          <h2 className="font-medium">Owner controls</h2>
          <p className="mb-3 text-xs text-muted">
            Only your wallet can do these. Your vault is created by your first{' '}
            <Link href="/invest" className="text-brand hover:underline">
              Buy
            </Link>
            ; withdraw any token from{' '}
            <Link href="/portfolio" className="text-brand hover:underline">
              Portfolio
            </Link>
            .
          </p>
          <ul className="space-y-2 text-sm">
            {OWNER_ACTIONS.map((a) => (
              <li key={a.fn} className="flex items-center justify-between gap-3">
                <span>
                  <span className="font-mono text-xs text-muted">{a.fn}</span>
                  <br />
                  {a.what}
                </span>
                {a.fn === 'withdraw' && (
                  <Link
                    href="/portfolio"
                    className="shrink-0 border border-ink bg-accent px-3 py-1 text-xs text-ink"
                  >
                    Withdraw
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className=" border border-line bg-panel p-5">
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
