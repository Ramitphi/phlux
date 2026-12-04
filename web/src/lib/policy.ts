// Policy screen helpers: fetch GET /v1/ui/policy (WP-32) and turn it into plain English.
// Types are defined locally: the web app must not import from agent/.
// No mocks here on purpose: if the API is down the page says so.

export interface PolicyDefaults {
  maxTradeUsdc: number;
  dailyCapUsdc: number;
  allowedAssets: string[];
  allowedIssuers: string[];
  maxSlippageBps: number;
  quoteMaxAgeSec: number;
  refMaxAgeSec: number;
}

export interface UiPolicy {
  defaults: PolicyDefaults;
  previewMaxUsd: number;
  live: { orders: boolean; ensRegister: boolean };
  hederaNetwork: string;
}

export class AgentApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Base URL of the agent API, or null when NEXT_PUBLIC_AGENT_API_URL is unset. */
export const agentApiBase = (raw = process.env.NEXT_PUBLIC_AGENT_API_URL): string | null =>
  raw ? raw.replace(/\/+$/, '') : null;

export async function toApiError(res: Response): Promise<AgentApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  const code = body.error ?? `http_${res.status}`;
  return new AgentApiError(res.status, code, `Agent API ${res.status}: ${body.message ?? code}`);
}

/** fetch() that turns network failures into AgentApiError('unreachable'). */
export async function agentFetch(
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(8000) });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new AgentApiError(0, 'unreachable', `Agent API unreachable (${String(e)})`);
  }
}

export async function fetchUiPolicy(base: string, fetchImpl?: typeof fetch): Promise<UiPolicy> {
  const res = await agentFetch(`${base}/v1/ui/policy`, {}, fetchImpl);
  if (!res.ok) throw await toApiError(res);
  const p = (await res.json()) as UiPolicy;
  if (!p?.defaults || !p.live)
    throw new AgentApiError(200, 'bad_shape', 'Unexpected policy response');
  return p;
}

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');

export function formatDuration(sec: number): string {
  if (sec < 60) return `${sec} second${sec === 1 ? '' : 's'}`;
  const m = Math.round(sec / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

/** 50 bps -> "0.5%". */
export const bpsToPercent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

export interface LimitLine {
  label: string;
  value: string;
  plain: string;
}

/** Each limit as a label, a short value and a one-sentence explanation. */
export function describeLimits(d: PolicyDefaults): LimitLine[] {
  const slip = bpsToPercent(d.maxSlippageBps);
  return [
    {
      label: 'Max per trade',
      value: `${usd(d.maxTradeUsdc)} USDC`,
      plain: `The agent never spends more than ${usd(d.maxTradeUsdc)} on a single trade.`,
    },
    {
      label: 'Daily cap',
      value: `${usd(d.dailyCapUsdc)} USDC`,
      plain: `Across all trades, at most ${usd(d.dailyCapUsdc)} per UTC day.`,
    },
    {
      label: 'Allowed assets',
      value: list(d.allowedAssets),
      plain: 'The agent can only buy or sell these tickers.',
    },
    {
      label: 'Allowed issuers',
      value: list(d.allowedIssuers),
      plain: 'Only tokenized stocks from these issuers are eligible.',
    },
    {
      label: 'Max slippage',
      value: slip,
      plain: `A trade is skipped if the price could move more than ${slip} against you.`,
    },
    {
      label: 'Quote freshness',
      value: formatDuration(d.quoteMaxAgeSec),
      plain: `Venue quotes older than ${formatDuration(d.quoteMaxAgeSec)} are thrown away.`,
    },
    {
      label: 'Reference price freshness',
      value: formatDuration(d.refMaxAgeSec),
      plain: `The oracle reference price must be newer than ${formatDuration(d.refMaxAgeSec)}.`,
    },
  ];
}

export interface VaultAction {
  fn: string;
  what: string;
}

/** Mirrors the onlyOwner functions in contracts/src/PhluxVault.sol (ARCHITECTURE §2). */
export const OWNER_ACTIONS: VaultAction[] = [
  { fn: 'withdraw', what: 'Withdraw any token from the vault to your wallet' },
  { fn: 'pause', what: 'Pause the agent: every agent action reverts' },
  { fn: 'unpause', what: 'Let the agent act again' },
  { fn: 'setPolicy', what: 'Change the limits above' },
  { fn: 'setAgent', what: 'Replace (or revoke) the agent key' },
  { fn: 'setAllowedTarget', what: 'Allow or block a venue/router contract' },
  { fn: 'setAllowedToken', what: 'Allow or block a token' },
  { fn: 'ownerExecute', what: 'Run an over-limit trade yourself, signed in your wallet' },
];

/** Mirrors the onlyAgent functions in contracts/src/PhluxVault.sol. */
export const AGENT_ACTIONS: VaultAction[] = [
  { fn: 'execute', what: 'Trade on an allowed venue, within the per-trade and daily limits' },
  { fn: 'bridgeCash', what: 'Move USDC between chains, under a daily cap' },
];
