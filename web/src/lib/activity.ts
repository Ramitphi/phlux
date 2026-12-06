// Activity page data: client for GET /v1/ui/activity plus pure helpers (unit-tested).
// The message types mirror agent/src/hedera/hcs/schema.ts (HcsMessage); defined locally
// because web must not import agent.
import { CHAINS, type ChainKey, type DecisionRecord } from '@phlux/config';

export type DecisionMessage = DecisionRecord & { kind: 'decision' };

export interface LedgerMessage {
  v: 1;
  kind: 'ledger';
  ts: string;
  type: 'revenue' | 'cost';
  amount: string;
  token: string;
  counterparty: string;
  ref: string;
}

export type HcsMessage = DecisionMessage | LedgerMessage;

export interface ActivityEntry {
  sequenceNumber: number;
  consensusTimestamp: string;
  hashscanUrl: string;
  message: HcsMessage;
}

export type HederaNetwork = 'mainnet' | 'testnet';

export interface UiActivity {
  network: HederaNetwork;
  topicId: string | null;
  topicUrl: string | null;
  entries: ActivityEntry[];
}

export const ACTIVITY_REFRESH_MS = 15_000;

/** HashScan base for a network, derived from the registry's Hedera explorer URL. */
export function hashscanBase(network: HederaNetwork): string {
  return CHAINS.hedera.explorerUrl.replace(/\/(mainnet|testnet)\/?$/, `/${network}`);
}

const HEDERA_TX = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/;

export interface TxLink {
  label: string;
  url: string | null;
}

/**
 * Link for a tx id/hash in a decision record. Hedera ids (0.0.x@s.n) go to HashScan; 0x hashes
 * go to the explorer of the decision's chain (from @phlux/config). Unknown formats get no link.
 */
export function txLink(tx: string, network: HederaNetwork, chain?: ChainKey): TxLink {
  const short = tx.length > 20 ? `${tx.slice(0, 10)}…${tx.slice(-6)}` : tx;
  const m = HEDERA_TX.exec(tx);
  if (m) return { label: tx, url: `${hashscanBase(network)}/transaction/${m[1]}-${m[2]}-${m[3]}` };
  if (/^0x[0-9a-fA-F]{64}$/.test(tx) && chain) {
    const base = chain === 'hedera' ? hashscanBase(network) : CHAINS[chain]?.explorerUrl;
    if (base) return { label: short, url: `${base}/${chain === 'hedera' ? 'transaction' : 'tx'}/${tx}` };
  }
  return { label: short, url: null };
}

/** Newest first by sequence number (the API already sorts; this is a guard). */
export function sortEntries(entries: ActivityEntry[]): ActivityEntry[] {
  return [...entries].sort((a, b) => b.sequenceNumber - a.sequenceNumber);
}

/**
 * Chain + venue the decision chose: the first (best-ranked) quote on the chosen chain.
 * The record has no side, so we keep the agent's ranking order rather than re-sorting by price.
 */
export function chosenVenue(d: DecisionRecord): string | null {
  if (!d.chain) return null;
  const q = d.quotes.find((x) => x.chain === d.chain);
  return q ? `${d.chain} · ${q.venue}` : d.chain;
}

export const DECISION_STYLES: Record<DecisionRecord['decision'], string> = {
  execute: 'border-ink bg-accent text-ink',
  wait: 'border-line bg-panel text-muted',
  escalate: 'border-warn bg-warn/10 text-warn',
  reject: 'border-reject bg-reject/10 text-reject',
};

/**
 * Badge for a decision. An "execute" decision with no tx hashes was a quote or ask (nothing was
 * traded), so it must not look like a trade. Only records with tx hashes read "Executed".
 */
export function decisionBadge(m: Pick<DecisionRecord, 'decision' | 'txHashes'>): {
  label: string;
  style: string;
} {
  if (m.txHashes.length > 0) return { label: 'Executed', style: DECISION_STYLES.execute };
  if (m.decision === 'execute') return { label: 'Quote · best route', style: DECISION_STYLES.wait };
  return { label: m.decision, style: DECISION_STYLES[m.decision] };
}

/** Consensus timestamp ("seconds.nanos") or ISO string → Date. */
export function entryDate(e: ActivityEntry): Date {
  const secs = Number(e.consensusTimestamp);
  return Number.isFinite(secs) ? new Date(secs * 1000) : new Date(e.message.ts);
}

export async function fetchActivity(
  baseUrl: string | undefined,
  limit = 50,
  fetchImpl: typeof fetch = fetch,
): Promise<UiActivity> {
  if (!baseUrl) throw new Error('NEXT_PUBLIC_AGENT_API_URL is not set');
  const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/v1/ui/activity?limit=${limit}`);
  if (!res.ok) throw new Error(`Activity API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as UiActivity;
}
