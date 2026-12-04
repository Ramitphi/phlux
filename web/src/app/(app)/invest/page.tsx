'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  DECISION_COPY,
  InvestError,
  formatBps,
  formatUsd,
  hederaRow,
  investApi,
  isHederaAccountId,
  marketLabel,
  pickWinner,
  quickPicks,
  type AskResult,
  type OrderOutcome,
  type PipelineResponse,
  type RankedRow,
} from '@/lib/invest';

const ACCOUNT_KEY = 'phlux.hederaAccount';
const errText = (e: unknown) =>
  e instanceof InvestError ? e.message : e instanceof Error ? e.message : String(e);

const TONE = {
  ok: 'border-accent/40 bg-accent/10 text-accent',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  bad: 'border-red-400/40 bg-red-400/10 text-red-400',
};

function Card({
  title,
  right,
  children,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line bg-panel p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        {right}
      </div>
      {children}
    </div>
  );
}

function Badge({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <span className={`rounded border px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>
      {children}
    </span>
  );
}

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-red-400/40 bg-red-400/10 p-3 text-sm text-red-300"
    >
      {children}
    </p>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-3" aria-label="Loading quotes">
      {[40, 100, 60].map((h) => (
        <div
          key={h}
          className="rounded-lg border border-line bg-panel"
          style={{ height: h * 1.5 }}
        />
      ))}
    </div>
  );
}

function VenueTable({ rows, winner }: { rows: RankedRow[]; winner: RankedRow | null }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            {['#', 'Venue', 'Token', 'Avg price', 'Gas', 'Cash move', 'Effective', ''].map((h) => (
              <th key={h} className="px-2 py-2 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const win = winner?.rank === r.rank;
            return [
              <tr key={r.rank} className={`border-t border-line ${win ? 'bg-accent/5' : ''}`}>
                <td className="px-2 py-2 font-mono">{r.rank}</td>
                <td className="px-2 py-2">
                  <span className="font-medium">{r.venue}</span>{' '}
                  <span className="text-muted">· {r.chain}</span>{' '}
                  {win && <Badge tone="ok">best</Badge>}
                </td>
                <td className="px-2 py-2">
                  <span className="text-muted">{r.issuer}</span>{' '}
                  <span className="font-mono text-xs">
                    {r.token.length > 14 ? `${r.token.slice(0, 8)}…${r.token.slice(-4)}` : r.token}
                  </span>
                </td>
                <td className="px-2 py-2 font-mono">{formatUsd(r.avgPrice)}</td>
                <td className="px-2 py-2 font-mono">{formatUsd(r.gasUsd)}</td>
                <td className="px-2 py-2 font-mono">{formatUsd(r.rebalanceCostUsd)}</td>
                <td className="px-2 py-2 font-mono">
                  {formatUsd(r.effectivePrice)}
                  {r.premiumBps !== undefined && (
                    <div className="text-xs text-muted">{formatBps(r.premiumBps)}</div>
                  )}
                </td>
                <td className="px-2 py-2 text-right">
                  {r.reasons.length > 0 && (
                    <button
                      className="text-xs text-muted hover:text-white"
                      onClick={() => setOpen(open === r.rank ? null : r.rank)}
                      aria-expanded={open === r.rank}
                    >
                      {open === r.rank ? 'hide' : 'why'}
                    </button>
                  )}
                </td>
              </tr>,
              open === r.rank && (
                <tr key={`${r.rank}-why`} className={win ? 'bg-accent/5' : ''}>
                  <td colSpan={8} className="px-2 pb-3 text-xs text-muted">
                    <ul className="list-disc pl-6">
                      {r.reasons.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

function HederaOrder({ p, row }: { p: PipelineResponse; row: RankedRow }) {
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<OrderOutcome | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try {
      setAccount(localStorage.getItem(ACCOUNT_KEY) ?? '');
    } catch {
      // storage blocked (private mode): the field just starts empty
    }
  }, []);

  async function submit() {
    setBusy(true);
    setErr(null);
    setOut(null);
    try {
      localStorage.setItem(ACCOUNT_KEY, account.trim());
    } catch {
      // storage blocked: the id just is not remembered
    }
    try {
      setOut(await investApi.order(p.asset, p.notionalUsd, account.trim()));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const r = out?.result;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Buy {formatUsd(p.notionalUsd)} of {p.asset} via SODAX ({row.issuer}) and deliver it to your
        Hedera account.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          placeholder="Hedera account id, e.g. 0.0.12345"
          className="w-full rounded-md border border-line bg-bg px-3 py-2 font-mono text-sm outline-none focus:border-muted"
        />
        <button
          onClick={submit}
          disabled={busy || !isHederaAccountId(account)}
          className="shrink-0 rounded-md bg-accent px-4 py-2 font-medium text-bg disabled:opacity-40"
        >
          {busy ? 'Checking…' : 'Buy on Hedera'}
        </button>
      </div>
      {account && !isHederaAccountId(account) && (
        <p className="text-xs text-warn">Format: 0.0.&lt;number&gt;</p>
      )}
      {err && <ErrorBox>{err}</ErrorBox>}
      {r && (
        <dl className="space-y-1 rounded-md border border-line p-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Status</dt>
            <dd>
              <Badge tone={r.status === 'failed' ? 'bad' : r.dryRun ? 'warn' : 'ok'}>
                {r.status}
              </Badge>
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">{r.dryRun ? 'Would charge' : 'Charged'}</dt>
            <dd className="font-mono">{formatUsd(out.wouldChargeUsd ?? r.order.priceUsd)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Phlux fee</dt>
            <dd className="font-mono">{formatUsd(out.feeUsd ?? r.order.feeUsd)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Delivery</dt>
            <dd className="text-right">
              {r.order.asset} → <span className="font-mono">{r.order.recipient}</span> on{' '}
              {r.order.chain}
            </dd>
          </div>
          {r.dryRun && (
            <p className="pt-1 text-xs text-muted">Dry run: nothing was charged or broadcast.</p>
          )}
          {r.error && <p className="pt-1 text-xs text-red-300">{r.error}</p>}
          {r.links.map((l) => (
            <a
              key={l}
              href={l}
              target="_blank"
              rel="noreferrer"
              className="block truncate text-xs text-accent hover:underline"
            >
              {l}
            </a>
          ))}
        </dl>
      )}
    </div>
  );
}

function Results({ data }: { data: AskResult }) {
  const p = data.result;
  const { intent, llm } = data;
  const winner = p ? pickWinner(p.ranked) : null;
  const hedera = p ? hederaRow(p.ranked) : null;
  const decision = p ? DECISION_COPY[p.decision] : null;
  return (
    <div className="space-y-4">
      <Card
        title="Intent"
        right={
          <Badge tone={llm.used ? 'ok' : 'warn'}>
            {llm.used ? `AI · ${llm.model ?? 'LLM'}` : 'rule-based parser'}
          </Badge>
        }
      >
        <p className="font-mono text-sm">
          {intent.action} · {intent.side} {formatUsd(intent.notionalUsd)} of {intent.asset ?? '—'}
          {intent.urgency ? ` · ${intent.urgency}` : ''}
        </p>
      </Card>

      {p && (
        <Card
          title={`Venues for ${p.asset}`}
          right={
            <div className="flex flex-wrap items-center gap-2">
              {p.source === 'mock' && <Badge tone="warn">mock quotes</Badge>}
              {decision && <Badge tone={decision.tone}>{decision.label}</Badge>}
            </div>
          }
        >
          <p className="mb-3 text-sm text-muted">
            {p.reference ? (
              <>
                Reference{' '}
                <span className="font-mono text-white">{formatUsd(p.reference.price)}</span> from{' '}
                {p.reference.source} · {marketLabel(p.reference.marketOpen)}
                {p.reference.divergenceBps !== undefined &&
                  ` · sources diverge ${formatBps(p.reference.divergenceBps)}`}
              </>
            ) : (
              'No reference price available.'
            )}
          </p>
          {p.ranked.length ? (
            <VenueTable rows={p.ranked} winner={winner} />
          ) : (
            <p className="text-sm text-warn">No venue returned a quote.</p>
          )}
          {p.errors.length > 0 && (
            <details className="mt-3 text-xs text-muted">
              <summary className="cursor-pointer">
                {p.errors.length} venue(s) failed to quote
              </summary>
              <ul className="mt-2 space-y-1">
                {p.errors.map((e, i) => (
                  <li key={i}>
                    <span className="text-white">
                      {e.venue} · {e.chain}
                    </span>
                    {e.token ? ` (${e.token})` : ''}: {e.error}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {p.decision === 'escalate' && (
            <p className="mt-3 rounded-md border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
              This trade needs owner approval before the agent can execute it.
            </p>
          )}
          {p.reasons.length > 0 && (
            <p className="mt-3 text-xs text-muted">Policy: {p.reasons.join('; ')}</p>
          )}
        </Card>
      )}

      <Card
        title="Why"
        right={
          <Badge tone={llm.explain ? 'ok' : 'warn'}>
            {llm.explain ? 'AI explanation' : 'template explanation'}
          </Badge>
        }
      >
        <p className="whitespace-pre-line text-sm">{data.explanation}</p>
      </Card>

      {p && p.side === 'buy' && (
        <Card title="Execute">
          <div className="space-y-5">
            {hedera ? (
              <HederaOrder p={p} row={hedera} />
            ) : (
              <p className="text-sm text-muted">
                No SODAX/Hedera route for {p.asset} in this quote.
              </p>
            )}
            {winner && winner.chain !== 'hedera' && (
              <div className="border-t border-line pt-4">
                <button
                  disabled
                  className="w-full rounded-md border border-line py-2 text-sm text-muted sm:w-auto sm:px-4"
                >
                  Execute via your vault ({winner.venue} · {winner.chain})
                </button>
                <p className="mt-1 text-xs text-muted">Vault execution coming soon.</p>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function InvestPage() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<AskResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function run(t: string) {
    if (!t.trim()) return;
    setText(t);
    setBusy(true);
    setErr(null);
    setData(null);
    try {
      setData(await investApi.ask(t.trim()));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Invest</h1>
        <p className="mt-1 text-sm text-muted">
          Say what you want. The agent prices every venue and chain, then picks the cheapest all-in
          route.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(text);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="buy $50 of GOOGL"
          className="w-full rounded-md border border-line bg-panel px-3 py-2 outline-none focus:border-muted"
        />
        <button
          disabled={busy || !text.trim()}
          className="shrink-0 rounded-md bg-accent px-4 py-2 font-medium text-bg disabled:opacity-40"
        >
          {busy ? 'Quoting…' : 'Get quotes'}
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        {quickPicks().map((q) => (
          <button
            key={q}
            onClick={() => run(q)}
            disabled={busy}
            className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-white disabled:opacity-40"
          >
            {q}
          </button>
        ))}
      </div>
      {err && <ErrorBox>{err}</ErrorBox>}
      {busy && <Skeleton />}
      {data && <Results data={data} />}
    </section>
  );
}
