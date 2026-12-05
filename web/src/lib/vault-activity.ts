// Portfolio "Your vault activity": clients for the agent's vault routes plus pure helpers
// (unit-tested). Types mirror agent/src/api/vault-events (web must not import agent).
import type { ActivityEntry, DecisionMessage, UiActivity } from './activity';
import { entryDate } from './activity';

export type VaultEventKind =
  | 'deposit'
  | 'trade'
  | 'owner_trade'
  | 'bridge'
  | 'withdraw'
  | 'policy'
  | 'agent'
  | 'pause'
  | 'unpause';

export interface VaultEvent {
  chain: string;
  kind: VaultEventKind;
  ts: string;
  txHash: string;
  explorerUrl: string;
  amounts: { token: string; amount: string; symbol: string }[];
  summary: string;
}

export interface UiVaultEvents {
  vault: string;
  chains: { chain: string; status: 'ok' | 'no_vault' | 'error'; error?: string }[];
  events: VaultEvent[];
}

export type TimelineFilter = 'all' | 'moves' | 'decisions';

export type TimelineItem =
  | { type: 'move'; at: Date; key: string; event: VaultEvent }
  | {
      type: 'decision';
      at: Date;
      key: string;
      entry: ActivityEntry & { message: DecisionMessage };
    };

/** Kinds that move money (the "Money moves" filter); the rest are vault settings. */
export const MONEY_KINDS: ReadonlySet<VaultEventKind> = new Set([
  'deposit',
  'trade',
  'owner_trade',
  'bridge',
  'withdraw',
]);

/** Label + Signal-theme classes per event kind (accent is a fill, never text). */
export const KIND_LABELS: Record<VaultEventKind, { label: string; className: string }> = {
  deposit: { label: 'Deposit', className: 'border-ink bg-accent text-ink' },
  trade: { label: 'Agent trade', className: 'border-ink bg-panel text-ink' },
  owner_trade: { label: 'Your trade', className: 'border-ink bg-panel text-ink' },
  bridge: { label: 'Bridge', className: 'border-line bg-panel text-accent-ink' },
  withdraw: { label: 'Withdraw', className: 'border-line bg-panel text-ink' },
  policy: { label: 'Limits', className: 'border-line bg-panel text-muted' },
  agent: { label: 'Agent key', className: 'border-warn bg-warn/10 text-warn' },
  pause: { label: 'Paused', className: 'border-reject bg-reject/10 text-reject' },
  unpause: { label: 'Unpaused', className: 'border-line bg-panel text-muted' },
};

export const kindLabel = (k: string) =>
  KIND_LABELS[k as VaultEventKind] ?? { label: k, className: 'border-line bg-panel text-muted' };

/**
 * One newest-first timeline of onchain events and the agent's decisions. On equal times the
 * onchain move sorts above the decision (the decision caused it, so it came first).
 */
export function mergeTimeline(events: VaultEvent[], entries: ActivityEntry[]): TimelineItem[] {
  const moves: TimelineItem[] = events.map((event) => ({
    type: 'move',
    at: new Date(event.ts),
    key: `m:${event.chain}:${event.txHash}:${event.kind}`,
    event,
  }));
  const decisions: TimelineItem[] = entries
    .filter((e): e is ActivityEntry & { message: DecisionMessage } => e.message.kind === 'decision')
    .map((entry) => ({
      type: 'decision',
      at: entryDate(entry),
      key: `d:${entry.sequenceNumber}`,
      entry,
    }));
  return [...moves, ...decisions].sort(
    (a, b) =>
      b.at.getTime() - a.at.getTime() || (a.type === b.type ? 0 : a.type === 'move' ? -1 : 1),
  );
}

export function filterTimeline(items: TimelineItem[], f: TimelineFilter): TimelineItem[] {
  if (f === 'moves') return items.filter((i) => i.type === 'move' && MONEY_KINDS.has(i.event.kind));
  if (f === 'decisions') return items.filter((i) => i.type === 'decision');
  return items;
}

/** "Vault not created yet": every chain answered and none has the vault's code. */
export const vaultMissing = (r: Pick<UiVaultEvents, 'chains'>) =>
  r.chains.length > 0 && r.chains.every((c) => c.status === 'no_vault');

const base = (u: string | undefined) => {
  if (!u) throw new Error('NEXT_PUBLIC_AGENT_API_URL is not set');
  return u.replace(/\/$/, '');
};

/** Vault from GET /v1/accounts/:owner; null when the route is absent or has no vault. */
export async function fetchAccountVault(
  baseUrl: string | undefined,
  owner: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`${base(baseUrl)}/v1/accounts/${owner}`);
    if (!res.ok) return null;
    const v = ((await res.json()) as { vault?: unknown }).vault;
    return typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function fetchVaultEvents(
  baseUrl: string | undefined,
  vault: string,
  limit = 50,
  fetchImpl: typeof fetch = fetch,
): Promise<UiVaultEvents> {
  const res = await fetchImpl(`${base(baseUrl)}/v1/ui/vault-events?vault=${vault}&limit=${limit}`);
  if (!res.ok)
    throw new Error(`Vault events API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as UiVaultEvents;
}

export async function fetchVaultDecisions(
  baseUrl: string | undefined,
  vault: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UiActivity> {
  const res = await fetchImpl(`${base(baseUrl)}/v1/ui/activity?vault=${vault}&limit=100`);
  if (!res.ok) throw new Error(`Activity API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as UiActivity;
}
