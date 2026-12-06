// Agent handles + public profile (WP-46): pure helpers (unit-tested) and the GET /v1/agents client.
// Response shape mirrors agent/src/ens (ResolvedAgent) and TEXT_KEYS in agent/src/ens/records.ts;
// copied here because web must not import agent.
import { VAULT_CHAINS, getChain } from '@phlux/config';
import type { ActivityEntry, DecisionMessage, HederaNetwork } from './activity';
import { entryDate, hashscanBase } from './activity';
import { PARENT_ENS, ensFor } from './ens';
import { ensAppLink } from './onboard';

/** Same rule as the agent (POST /v1/agents, POST /v1/buy): 3-32 chars of a-z, 0-9, '-'. */
export const HANDLE_RE = /^[a-z0-9-]{3,32}$/;
export const isHandle = (h: string) => HANDLE_RE.test(h);
export const normalizeHandle = (s: string) => s.trim().toLowerCase();

/** `hundi.phluxtrade.eth` → `hundi`; null when the name is not a valid subname of the parent. */
export function handleFromEns(name: string | null | undefined): string | null {
  const suffix = `.${PARENT_ENS}`;
  if (!name || !name.toLowerCase().endsWith(suffix)) return null;
  const h = name.slice(0, -suffix.length).toLowerCase();
  return isHandle(h) ? h : null;
}

/** localStorage key for the handle a wallet registered (written after a successful buy). */
export const handleStorageKey = (owner: string) => `phlux.handle.${owner.toLowerCase()}`;

/** GET /v1/agents/:name (found). */
export interface ResolvedAgent {
  name: string;
  found: boolean;
  addresses: Partial<Record<string, string>>;
  texts: Record<string, string>;
}

export const TEXT_KEYS = {
  description: 'description',
  url: 'url',
  context: 'agent-context',
  endpointWeb: 'agent-endpoint[web]',
  endpointA2a: 'agent-endpoint[a2a]',
  hcsTopic: 'phlux.hcs.topic',
  hederaAccount: 'phlux.hedera.account',
  capabilities: 'phlux.capabilities',
  assets: 'phlux.assets',
  owner: 'phlux.owner',
  /** Manager (fund-manager agent) ENS name; defaults to the parent name. */
  manager: 'phlux.manager',
} as const;

export type AgentLookup = { status: 'found'; agent: ResolvedAgent } | { status: 'not_found' };

/** Resolve `<handle>.phluxtrade.eth` through the agent. 404 → not_found; other errors throw. */
export async function fetchAgent(
  baseUrl: string | undefined,
  handle: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<AgentLookup> {
  if (!baseUrl) throw new Error('NEXT_PUBLIC_AGENT_API_URL is not set');
  const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/v1/agents/${ensFor(handle)}`);
  if (res.status === 404) return { status: 'not_found' };
  if (!res.ok) throw new Error(`Agents API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const agent = (await res.json()) as ResolvedAgent;
  return agent.found === false ? { status: 'not_found' } : { status: 'found', agent };
}

/** Owner of a resolved name: the `phlux.owner` record, else the Ethereum address record. */
export const agentOwner = (a: ResolvedAgent): string | null =>
  a.texts[TEXT_KEYS.owner] ?? a.addresses.ethereum ?? null;

export type Availability =
  'empty' | 'invalid' | 'checking' | 'available' | 'yours' | 'taken' | 'error';

/** Live availability of a handle for `owner`, from the lookup state. */
export function availability(a: {
  handle: string;
  owner: string | null | undefined;
  lookup: AgentLookup | undefined;
  loading?: boolean;
  error?: boolean;
}): Availability {
  if (!a.handle) return 'empty';
  if (!isHandle(a.handle)) return 'invalid';
  if (a.error) return 'error';
  if (a.loading || !a.lookup) return 'checking';
  if (a.lookup.status === 'not_found') return 'available';
  const o = agentOwner(a.lookup.agent);
  return o && a.owner && o.toLowerCase() === a.owner.toLowerCase() ? 'yours' : 'taken';
}

/** Buy needs a handle that is free or already this wallet's. */
export const canUseHandle = (s: Availability) => s === 'available' || s === 'yours';

export const AVAILABILITY_COPY: Record<Availability, { text: string; className: string }> = {
  empty: { text: 'Pick a name for your vault.', className: 'text-muted' },
  invalid: { text: '3–32 characters: a–z, 0–9 and hyphens.', className: 'text-warn' },
  checking: { text: 'Checking…', className: 'text-muted' },
  available: { text: '✓ Available', className: 'text-accent-ink' },
  yours: { text: '✓ Already yours', className: 'text-accent-ink' },
  taken: { text: '✗ Taken. Try another name.', className: 'text-reject' },
  error: { text: 'Could not check this name right now.', className: 'text-warn' },
};

/** The wallet's existing handle: the accounts API's `ens` first, then the saved one. */
export const existingHandle = (ens: string | null | undefined, saved: string | null | undefined) =>
  handleFromEns(ens) ?? (saved && isHandle(saved) ? saved : null);

const list = (s: string | undefined) =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** Pretty-print JSON text; the raw text when it does not parse. */
export function prettyJson(s: string | undefined): string | null {
  if (!s) return null;
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

export interface ProfileChainRow {
  chain: string;
  name: string;
  address: string | null;
  href: string | null;
  deployed: boolean | null;
}

export interface ProfileView {
  name: string;
  handle: string;
  description: string | null;
  ensUrl: string;
  owner: string | null;
  /** The Phlux agent that manages this vault (ENS name + app link). */
  manager: { name: string; href: string };
  vault: string | null;
  chains: ProfileChainRow[];
  meta: {
    capabilities: string[];
    assets: string[];
    context: string | null;
    endpointWeb: string | null;
    endpointA2a: string | null;
    url: string | null;
    hcsTopic: { id: string; href: string } | null;
    hederaAccount: { id: string; href: string } | null;
  };
}

/** Records from ENS (+ deployed flags from GET /v1/accounts/:owner) → what the profile shows. */
export function profileView(
  handle: string,
  a: ResolvedAgent,
  deployed: Partial<Record<string, boolean>> | undefined = undefined,
  network: HederaNetwork = 'testnet',
): ProfileView {
  const t = a.texts;
  const chains = VAULT_CHAINS.map((k) => {
    const c = getChain(k);
    const address = a.addresses[k] ?? null;
    return {
      chain: k,
      name: c.name,
      address,
      href: address && c.explorerUrl ? `${c.explorerUrl}/address/${address}` : null,
      deployed: deployed ? deployed[k] === true : null,
    };
  });
  const hs = hashscanBase(network);
  const topic = t[TEXT_KEYS.hcsTopic];
  const account = t[TEXT_KEYS.hederaAccount];
  const manager = t[TEXT_KEYS.manager] || PARENT_ENS;
  return {
    name: a.name,
    handle,
    description: t[TEXT_KEYS.description] ?? null,
    ensUrl: ensAppLink(a.name),
    owner: agentOwner(a),
    manager: { name: manager, href: ensAppLink(manager) },
    vault: chains.find((c) => c.address)?.address ?? null,
    chains,
    meta: {
      capabilities: list(t[TEXT_KEYS.capabilities]),
      assets: list(t[TEXT_KEYS.assets]),
      context: prettyJson(t[TEXT_KEYS.context]),
      endpointWeb: t[TEXT_KEYS.endpointWeb] ?? null,
      endpointA2a: t[TEXT_KEYS.endpointA2a] ?? null,
      url: t[TEXT_KEYS.url] ?? null,
      hcsTopic: topic ? { id: topic, href: `${hs}/topic/${topic}` } : null,
      hederaAccount: account ? { id: account, href: `${hs}/account/${account}` } : null,
    },
  };
}

/** This vault's agent decisions (the activity route is already vault-filtered), newest first. */
export function recentDecisions(
  entries: ActivityEntry[],
  max = 10,
): (ActivityEntry & { message: DecisionMessage })[] {
  return entries
    .filter((e): e is ActivityEntry & { message: DecisionMessage } => e.message.kind === 'decision')
    .sort((x, y) => entryDate(y).getTime() - entryDate(x).getTime())
    .slice(0, max);
}
