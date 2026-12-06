'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useReadContract } from 'wagmi';
import { DECISION_STYLES, chosenVenue, txLink, type HederaNetwork } from '@/lib/activity';
import { vaultFactory } from '@/lib/onboard';
import { formatAmount } from '@/lib/portfolio';
import {
  fetchAccountVault,
  fetchVaultDecisions,
  fetchVaultEvents,
  filterTimeline,
  kindLabel,
  mergeTimeline,
  vaultMissing,
  type TimelineFilter,
  type TimelineItem,
} from '@/lib/vault-activity';
import { WEB_CHAINS } from '@/lib/wagmi';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;
const FACTORY = vaultFactory();
// contracts/src/PhluxVaultFactory.sol: predictVault(owner) → CREATE2 address (same on every chain).
const PREDICT_ABI = [
  {
    type: 'function',
    name: 'predictVault',
    stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }],
    outputs: [{ type: 'address' }],
  },
] as const;

const FILTERS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'moves', label: 'Money moves' },
  { key: 'decisions', label: 'Agent decisions' },
];

/** Vault address: the accounts API first, else the factory's CREATE2 prediction. */
function useVault(owner: `0x${string}`) {
  const account = useQuery({
    queryKey: ['account-vault', owner],
    queryFn: () => fetchAccountVault(API, owner),
    enabled: !!API,
  });
  const predicted = useReadContract({
    address: FACTORY ?? undefined,
    abi: PREDICT_ABI,
    functionName: 'predictVault',
    args: [owner],
    chainId: WEB_CHAINS[0].id,
    query: { enabled: !!FACTORY && account.isFetched && !account.data },
  });
  const vault = account.data ?? (predicted.data as string | undefined) ?? null;
  const loading = account.isLoading || (!account.data && !!FACTORY && predicted.isLoading);
  return { vault, loading };
}

function Item({ item, network }: { item: TimelineItem; network: HederaNetwork }) {
  const time = item.at.toLocaleString();
  if (item.type === 'move') {
    const e = item.event;
    const k = kindLabel(e.kind);
    return (
      <li className="border border-line bg-panel px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`border px-2 py-0.5 text-xs font-medium uppercase ${k.className}`}>
            {k.label}
          </span>
          <span className="capitalize text-muted">{e.chain}</span>
          <a
            href={e.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="ml-auto font-mono text-xs text-muted hover:text-brand"
          >
            {time} ↗
          </a>
        </div>
        <p className="mt-1">{e.summary}</p>
        {e.amounts.length > 0 && (
          <p className="mt-1 font-mono text-xs text-muted">
            {e.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol}`).join(' → ')}
          </p>
        )}
      </li>
    );
  }
  const { entry } = item;
  const m = entry.message;
  const venue = chosenVenue(m);
  return (
    <li className="border border-rule bg-panel px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`border px-2 py-0.5 text-xs font-medium uppercase ${DECISION_STYLES[m.decision]}`}
        >
          {m.decision}
        </span>
        <span className="text-xs text-muted">Agent decision · recorded on Hedera</span>
        {venue && <span className="font-mono text-xs">{venue}</span>}
        <a
          href={entry.hashscanUrl}
          target="_blank"
          rel="noreferrer"
          className="ml-auto font-mono text-xs text-muted hover:text-brand"
        >
          {time} · HashScan ↗
        </a>
      </div>
      <p className="mt-1 font-medium">“{m.intent}”</p>
      <p className="mt-1 text-muted">{m.reasoning}</p>
      {m.txHashes.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-3 text-xs">
          {m.txHashes.map((h) => {
            const l = txLink(h, network, m.chain);
            return l.url ? (
              <a
                key={h}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-brand hover:underline"
              >
                {l.label} ↗
              </a>
            ) : (
              <span key={h} className="font-mono text-muted">
                {l.label}
              </span>
            );
          })}
        </div>
      )}
    </li>
  );
}

export function VaultActivity({ owner }: { owner: `0x${string}` }) {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const { vault, loading } = useVault(owner);
  const events = useQuery({
    queryKey: ['vault-events', vault],
    queryFn: () => fetchVaultEvents(API, vault!),
    enabled: !!vault,
    retry: 1,
  });
  const decisions = useQuery({
    queryKey: ['vault-decisions', vault],
    queryFn: () => fetchVaultDecisions(API, vault!),
    enabled: !!vault,
    retry: 1,
  });
  const items = mergeTimeline(events.data?.events ?? [], decisions.data?.entries ?? []);
  const shown = filterTimeline(items, filter);
  const chainErrors = events.data?.chains.filter((c) => c.status === 'error') ?? [];

  let body: React.ReactNode;
  if (loading) body = <p className="text-sm text-muted">Finding your vault…</p>;
  else if (!vault || (events.data && vaultMissing(events.data) && items.length === 0))
    body = (
      <p className="border border-dashed border-line p-6 text-center text-sm text-muted">
        No vault yet. Your first{' '}
        <Link href="/invest" className="text-brand hover:underline">
          Buy
        </Link>{' '}
        creates it; its trades and the agent&apos;s reasons will show up here.
      </p>
    );
  else if (events.isLoading || decisions.isLoading)
    body = <p className="text-sm text-muted">Loading activity…</p>;
  else
    body = (
      <>
        {(events.error || decisions.error) && (
          <p className="border border-reject bg-reject/10 p-3 text-sm text-reject">
            {events.error && `Could not load onchain events: ${events.error.message}. `}
            {decisions.error && `Could not load agent decisions: ${decisions.error.message}.`}
          </p>
        )}
        {chainErrors.length > 0 && (
          <p className="text-xs text-warn">
            Some chains could not be read: {chainErrors.map((c) => c.chain).join(', ')}.
          </p>
        )}
        {shown.length === 0 ? (
          <p className="text-sm text-muted">Nothing here yet.</p>
        ) : (
          <ul className="space-y-2">
            {shown.map((i) => (
              <Item key={i.key} item={i} network={decisions.data?.network ?? 'testnet'} />
            ))}
          </ul>
        )}
      </>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Your vault activity</h2>
          <p className="text-sm text-muted">
            How your funds moved, and why the agent moved them.
            {vault && <span className="ml-1 font-mono text-xs">{vault}</span>}
          </p>
        </div>
        <div className="flex border border-line text-sm">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1 ${filter === f.key ? 'bg-accent text-ink' : 'bg-panel text-muted hover:text-ink'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {body}
    </div>
  );
}
