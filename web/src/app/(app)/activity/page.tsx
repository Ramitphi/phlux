'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ACTIVITY_REFRESH_MS,
  DECISION_STYLES,
  chosenVenue,
  entryDate,
  fetchActivity,
  sortEntries,
  txLink,
  type ActivityEntry,
  type DecisionMessage,
  type HederaNetwork,
  type LedgerMessage,
} from '@/lib/activity';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;

function Time({ e }: { e: ActivityEntry }) {
  return (
    <a href={e.hashscanUrl} target="_blank" rel="noreferrer" className="font-mono text-xs text-muted hover:text-accent">
      #{e.sequenceNumber} · {entryDate(e).toLocaleString()}
    </a>
  );
}

function Decision({ e, m, network }: { e: ActivityEntry; m: DecisionMessage; network: HederaNetwork }) {
  const venue = chosenVenue(m);
  return (
    <li className="rounded-lg border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded border px-2 py-0.5 text-xs font-medium uppercase ${DECISION_STYLES[m.decision]}`}>
          {m.decision}
        </span>
        {venue && <span className="font-mono text-sm">{venue}</span>}
        <span className="ml-auto">
          <Time e={e} />
        </span>
      </div>
      <p className="mt-2 font-medium">“{m.intent}”</p>
      <p className="mt-1 text-sm text-muted">{m.reasoning}</p>
      {m.txHashes.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-3 text-xs">
          {m.txHashes.map((h) => {
            const l = txLink(h, network, m.chain);
            return l.url ? (
              <a key={h} href={l.url} target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline">
                {l.label} ↗
              </a>
            ) : (
              <span key={h} className="font-mono text-muted">{l.label}</span>
            );
          })}
        </div>
      )}
    </li>
  );
}

function Ledger({ e, m }: { e: ActivityEntry; m: LedgerMessage }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-4 py-2 text-sm">
      <span className={m.type === 'revenue' ? 'text-accent' : 'text-warn'}>
        {m.type === 'revenue' ? '+' : '−'}
        {m.amount} {m.token}
      </span>
      <span className="text-muted">
        {m.type} · {m.counterparty}
      </span>
      <span className="ml-auto">
        <Time e={e} />
      </span>
    </li>
  );
}

export default function ActivityPage() {
  const { data, error, isFetching } = useQuery({
    queryKey: ['ui-activity'],
    queryFn: () => fetchActivity(API),
    refetchInterval: ACTIVITY_REFRESH_MS,
    retry: 1,
  });

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Activity</h1>
        {data?.topicId ? (
          <p className="mt-1 text-sm text-muted">
            Every decision is recorded on Hedera Consensus Service · topic{' '}
            <a href={data.topicUrl ?? '#'} target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline">
              {data.topicId}
            </a>{' '}
            ({data.network}){isFetching && ' · refreshing…'}
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted">The agent&apos;s decisions and x402 payments, newest first.</p>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-red-400/40 bg-red-400/10 p-4 text-sm text-red-400">
          Could not load activity: {error.message}
        </p>
      )}
      {!data && !error && <p className="text-sm text-muted">Loading activity…</p>}
      {data && !data.topicId && (
        <p className="rounded-lg border border-dashed border-line p-8 text-center text-muted">
          Hedera log not set up yet. Decisions will appear here once the agent has an HCS topic.
        </p>
      )}
      {data?.topicId && data.entries.length === 0 && (
        <p className="text-sm text-muted">No messages on the topic yet.</p>
      )}
      {data && data.entries.length > 0 && (
        <ul className="space-y-3">
          {sortEntries(data.entries).map((e) =>
            e.message.kind === 'decision' ? (
              <Decision key={e.sequenceNumber} e={e} m={e.message} network={data.network} />
            ) : (
              <Ledger key={e.sequenceNumber} e={e} m={e.message} />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
