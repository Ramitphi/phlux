// Invest page client + pure helpers (WP-22). Talks to the agent's free UI routes:
// POST /v1/ui/ask and POST /v1/orders (dry run unless ORDERS_LIVE). No mock fallback:
// if the API is unreachable the page says so.
// Types mirror agent/src/pipeline (PipelineResponse, RankedRow), agent/src/planner (AskResult)
// and agent/src/orders (OrderResult); web must not import agent, so they are copied here.
import { ASSETS, type ChainKey, type Decision, type Issuer, type Side } from '@phlux/config';

export interface RankedRow {
  rank: number;
  venue: string;
  chain: ChainKey;
  issuer: Issuer;
  token: string;
  avgPrice: number;
  gasUsd: number;
  rebalanceCostUsd: number | null;
  effectivePrice: number | null;
  premiumBps?: number;
  reasons: string[];
}

export interface PipelineResponse {
  source: 'live' | 'mock';
  asset: string;
  side: Side;
  notionalUsd: number;
  reference: {
    price: number;
    source: string;
    marketOpen: boolean | null;
    divergenceBps?: number;
  } | null;
  ranked: RankedRow[];
  decision: Decision;
  reasons: string[];
  errors: { venue: string; chain: ChainKey; token?: string; error: string }[];
  hcs: { topicId?: string; status: 'logged' | 'dry-run' | 'skipped' };
  quotedAt: string;
}

export interface AskResult {
  intent: {
    action: string;
    asset: string | null;
    side: Side;
    notionalUsd: number;
    urgency?: string;
  };
  result: PipelineResponse | null;
  explanation: string;
  llm: { model: string | null; used: boolean; intent: boolean; explain: boolean };
}

export interface OrderResult {
  status: 'filled' | 'dry-run' | 'failed' | 'refunded' | 'refund_failed';
  dryRun: boolean;
  order: {
    asset: string;
    notionalUsd: number;
    recipient: string;
    feeUsd: number;
    priceUsd: number;
    venue: 'sodax';
    chain: 'hedera';
  };
  txIds: string[];
  links: string[];
  error?: string;
}

/** What the UI shows for an order call: the result plus the dry-run charge headers. */
export interface OrderOutcome {
  result: OrderResult;
  wouldChargeUsd: number | null;
  feeUsd: number | null;
}

export class InvestError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
    message: string,
  ) {
    super(message);
  }
}

export interface InvestClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createInvestClient(opts: InvestClientOptions = {}) {
  const baseUrl = (opts.baseUrl ?? '').replace(/\/$/, '');
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 30_000;

  async function post(path: string, body: unknown): Promise<Response> {
    if (!baseUrl)
      throw new InvestError(0, {}, 'Agent API URL is not configured (NEXT_PUBLIC_AGENT_API_URL).');
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new InvestError(0, {}, `Agent API unreachable at ${baseUrl}. Is it deployed?`);
    }
    if (res.ok) return res;
    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new InvestError(res.status, parsed, errorMessage(res.status, parsed));
  }

  return {
    ask: async (text: string): Promise<AskResult> =>
      (await (await post('/v1/ui/ask', { text })).json()) as AskResult,
    order: async (asset: string, notionalUsd: number, recipient: string): Promise<OrderOutcome> => {
      const res = await post('/v1/orders', { asset, side: 'buy', notionalUsd, recipient });
      const num = (h: string) => {
        const v = res.headers.get(h);
        return v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);
      };
      return {
        result: (await res.json()) as OrderResult,
        wouldChargeUsd: num('x-phlux-would-charge-usd'),
        feeUsd: num('x-phlux-fee-usd'),
      };
    },
  };
}

export const investApi = createInvestClient({ baseUrl: process.env.NEXT_PUBLIC_AGENT_API_URL });

/** Maps an API error body to a sentence a user can act on. */
export function errorMessage(status: number, body: Record<string, unknown>): string {
  const msg = typeof body.message === 'string' ? body.message : undefined;
  switch (body.error) {
    case 'notional_too_large':
      return `Amount too large: the demo caps orders at $${body.maxUsd ?? 100}.`;
    case 'token_not_associated':
      return `Associate token ${body.tokenId} in HashPack first (Tokens → Associate), then retry.`;
    case 'order_limit':
      return `Order limit reached${msg ? `: ${msg}` : '.'}`;
    case 'unsupported_asset':
      return msg ?? 'This asset is not available on SODAX/Hedera.';
    case 'policy_refused': {
      const reasons = Array.isArray(body.reasons) ? body.reasons.join('; ') : '';
      return `Policy refused this order (${body.decision})${reasons ? `: ${reasons}` : '.'}`;
    }
    case 'no_quote':
      return 'No executable SODAX quote right now. Try again shortly.';
    case 'invalid_body':
      return 'The request was rejected as invalid. Check the account id and amount.';
  }
  if (status === 402)
    return 'Hedera orders are paid per call with x402 (HBAR or USDC on Hedera), the way agents use Phlux. To buy for yourself, use Buy above: it goes into your vault.';
  if (status === 429) return 'Rate limited. Wait a few seconds and try again.';
  if (typeof body.error === 'string') return msg ?? `Agent API error: ${body.error}`;
  return `Agent API error (${status}).`;
}

/** Rank-1 row with a usable effective price; null if nothing is executable. */
export function pickWinner(rows: RankedRow[]): RankedRow | null {
  const ok = rows.filter((r) => r.effectivePrice !== null).sort((a, b) => a.rank - b.rank);
  return ok[0] ?? null;
}

/** The SODAX row on Hedera, the only route `/v1/orders` can execute today. */
export const hederaRow = (rows: RankedRow[]) =>
  rows.find((r) => r.chain === 'hedera' && r.venue === 'sodax') ?? null;

export const isHederaAccountId = (s: string) => /^0\.0\.\d+$/.test(s.trim());

export function formatUsd(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatBps(bps: number | undefined): string {
  if (bps === undefined || !Number.isFinite(bps)) return '—';
  return `${bps > 0 ? '+' : ''}${bps.toFixed(1)} bps`;
}

export function marketLabel(open: boolean | null): string {
  return open === null ? 'market hours unknown' : open ? 'market open' : 'market closed';
}

export const DECISION_COPY: Record<Decision, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  execute: { label: 'Execute', tone: 'ok' },
  wait: { label: 'Wait', tone: 'warn' },
  escalate: { label: 'Needs owner approval', tone: 'warn' },
  reject: { label: 'Rejected', tone: 'bad' },
};

/** Quick-pick prompts built from the asset registry (no hard-coded tickers). */
export const quickPicks = (amountUsd = 5): string[] =>
  ASSETS.map((a) => `buy $${amountUsd} of ${a.symbol}`);
