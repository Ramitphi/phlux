'use client';

// Public vault profile body (WP-46). Everything is read live: ENS records via GET /v1/agents,
// deployed flags via GET /v1/accounts/:owner, holdings via /v1/ui/portfolio, decisions via HCS.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { DECISION_STYLES, chosenVenue } from '@/lib/activity';
import { buyApi } from '@/lib/buy';
import { ensFor } from '@/lib/ens';
import { fetchPortfolio, formatAmount, formatUsd, groupByChain } from '@/lib/portfolio';
import { fetchAgent, profileView, recentDecisions } from '@/lib/profile';
import { fetchVaultDecisions } from '@/lib/vault-activity';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;
const isAddr = (s: string | null): s is Address => !!s && /^0x[0-9a-fA-F]{40}$/.test(s);

function Card(p: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border border-line bg-panel p-5">
      <h2 className="text-lg font-semibold">{p.title}</h2>
      {p.note && <p className="mt-1 text-xs text-muted">{p.note}</p>}
      <div className="mt-3">{p.children}</div>
    </section>
  );
}

function Row(p: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-rule py-2 text-sm">
      <span className="text-muted">{p.label}</span>
      <span className="min-w-0 break-all text-right">{p.children}</span>
    </div>
  );
}

function Ext(p: { href: string; children: ReactNode }) {
  return (
    <a href={p.href} target="_blank" rel="noreferrer" className="text-brand hover:underline">
      {p.children} ↗
    </a>
  );
}

const Mono = ({ children }: { children: ReactNode }) => (
  <span className="font-mono text-xs">{children}</span>
);
const Err = ({ children }: { children: ReactNode }) => (
  <p className="border border-reject bg-reject/10 p-3 text-sm text-reject">{children}</p>
);

export function ProfileView({ handle }: { handle: string }) {
  const name = ensFor(handle);
  const agent = useQuery({
    queryKey: ['agent-name', handle],
    queryFn: () => fetchAgent(API, handle),
  });
  const found = agent.data?.status === 'found' ? agent.data.agent : null;
  const base = found ? profileView(handle, found) : null;
  const owner = isAddr(base?.owner ?? null) ? (base!.owner as Address) : null;
  const vault = base?.vault ?? null;

  const acct = useQuery({
    queryKey: ['phlux-account', owner],
    queryFn: () => buyApi.account(owner!),
    enabled: !!owner,
    retry: 1,
  });
  const holdings = useQuery({
    queryKey: ['portfolio', vault],
    queryFn: () => fetchPortfolio(API, { evm: vault! }),
    enabled: !!vault,
    retry: 1,
  });
  const decisions = useQuery({
    queryKey: ['vault-decisions', vault],
    queryFn: () => fetchVaultDecisions(API, vault!),
    enabled: !!vault,
    retry: 1,
  });

  if (agent.isLoading) return <p className="text-sm text-muted">Reading {name} from ENS…</p>;
  if (agent.error)
    return (
      <Err>
        Could not read {name}: {(agent.error as Error).message}
      </Err>
    );
  if (!found || !base)
    return (
      <section className="mx-auto max-w-xl space-y-3 border border-dashed border-line p-8 text-center">
        <h1 className="font-mono text-xl font-semibold">{name}</h1>
        <p className="text-muted">This vault name isn&apos;t registered yet.</p>
        <Link
          href="/invest"
          className="inline-block border border-line bg-accent px-4 py-2 font-semibold text-ink"
        >
          Claim it on Invest →
        </Link>
      </section>
    );

  const network = decisions.data?.network ?? 'testnet';
  const v = profileView(handle, found, acct.data?.deployed, network);
  const groups = holdings.data ? groupByChain(holdings.data) : [];
  const recent = recentDecisions(decisions.data?.entries ?? []);
  const m = v.meta;

  return (
    <div className="space-y-5">
      <header className="border-b-2 border-line pb-4">
        <p className="text-xs uppercase tracking-wide text-muted">Phlux vault</p>
        <h1 className="break-all font-mono text-2xl font-semibold">{v.name}</h1>
        {v.description && <p className="mt-1 text-muted">{v.description}</p>}
        <p className="mt-2 text-sm">
          <Ext href={v.ensUrl}>View on ENS</Ext>
        </p>
        <p className="mt-1 text-sm">
          <span className="text-muted">Managed by </span>
          <Ext href={v.manager.href}>{v.manager.name}</Ext>
        </p>
      </header>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Vault" note="Same address on every chain (CREATE2).">
          {v.chains.map((c) => (
            <Row key={c.chain} label={c.name}>
              {c.address ? (
                <span className="flex flex-wrap items-center justify-end gap-3 text-xs">
                  {c.deployed === true && <span className="text-accent-ink">✓ deployed</span>}
                  {c.deployed === false && <span className="text-muted">not deployed</span>}
                  {c.href ? (
                    <Ext href={c.href}>
                      <Mono>{c.address}</Mono>
                    </Ext>
                  ) : (
                    <Mono>{c.address}</Mono>
                  )}
                </span>
              ) : (
                <span className="text-muted">—</span>
              )}
            </Row>
          ))}
          <Row label="Owner">{v.owner ? <Mono>{v.owner}</Mono> : '—'}</Row>
        </Card>

        <Card
          title="Holdings"
          note={holdings.data ? `Total ${formatUsd(holdings.data.totalUsd)}` : undefined}
        >
          {!vault ? (
            <p className="text-sm text-muted">No vault address on this name.</p>
          ) : holdings.isLoading ? (
            <p className="text-sm text-muted">Loading holdings…</p>
          ) : holdings.error ? (
            <Err>Could not load holdings: {(holdings.error as Error).message}</Err>
          ) : groups.every((g) => g.holdings.length === 0) ? (
            <p className="text-sm text-muted">Nothing held yet.</p>
          ) : (
            groups
              .filter((g) => g.holdings.length > 0)
              .flatMap((g) =>
                g.holdings.map((x) => (
                  <Row key={`${g.chain}:${x.token}`} label={`${x.symbol} · ${g.chain}`}>
                    <span className="font-mono text-xs">
                      {formatAmount(x.amount, 4)} · {formatUsd(x.valueUsd)}
                    </span>
                  </Row>
                )),
              )
          )}
        </Card>
      </div>

      <Card title="Recent decisions" note="Each decision is recorded on Hedera Consensus Service.">
        {!vault ? (
          <p className="text-sm text-muted">No vault address on this name.</p>
        ) : decisions.isLoading ? (
          <p className="text-sm text-muted">Loading decisions…</p>
        ) : decisions.error ? (
          <Err>Could not load decisions: {(decisions.error as Error).message}</Err>
        ) : recent.length === 0 ? (
          <p className="text-sm text-muted">No decisions recorded yet.</p>
        ) : (
          <ul className="space-y-2">
            {recent.map((e) => (
              <li key={e.sequenceNumber} className="border border-rule px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`border px-2 py-0.5 text-xs font-medium uppercase ${DECISION_STYLES[e.message.decision]}`}
                  >
                    {e.message.decision}
                  </span>
                  {chosenVenue(e.message) && <Mono>{chosenVenue(e.message)}</Mono>}
                  <a
                    href={e.hashscanUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto font-mono text-xs text-muted hover:text-brand"
                  >
                    {new Date(e.message.ts).toLocaleString()} · HashScan ↗
                  </a>
                </div>
                <p className="mt-1 font-medium">“{e.message.intent}”</p>
                <p className="mt-1 text-muted">{e.message.reasoning}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="What's stored on ENS"
        note={`Read live from Ethereum mainnet: the text records on ${v.name}. Any ENS client sees the same.`}
      >
        <Row label="phlux.capabilities">{m.capabilities.join(', ') || '—'}</Row>
        <Row label="phlux.assets">{m.assets.join(', ') || '—'}</Row>
        <Row label="agent-endpoint[web]">
          {m.endpointWeb ? (
            <Ext href={m.endpointWeb}>
              <Mono>{m.endpointWeb}</Mono>
            </Ext>
          ) : (
            '—'
          )}
        </Row>
        <Row label="agent-endpoint[a2a]">
          {m.endpointA2a ? (
            <Ext href={m.endpointA2a}>
              <Mono>{m.endpointA2a}</Mono>
            </Ext>
          ) : (
            '—'
          )}
        </Row>
        <Row label="url">
          {m.url ? (
            <Ext href={m.url}>
              <Mono>{m.url}</Mono>
            </Ext>
          ) : (
            '—'
          )}
        </Row>
        {m.hcsTopic && (
          <Row label="phlux.hcs.topic">
            <Ext href={m.hcsTopic.href}>
              <Mono>{m.hcsTopic.id}</Mono>
            </Ext>
          </Row>
        )}
        {m.hederaAccount && (
          <Row label="phlux.hedera.account">
            <Ext href={m.hederaAccount.href}>
              <Mono>{m.hederaAccount.id}</Mono>
            </Ext>
          </Row>
        )}
        {m.context && (
          <div className="border-t border-rule pt-2">
            <p className="text-sm text-muted">agent-context</p>
            <pre className="mt-1 overflow-x-auto border border-rule bg-bg p-3 font-mono text-xs">
              {m.context}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
}
