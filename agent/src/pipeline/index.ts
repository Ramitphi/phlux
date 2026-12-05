// Live quote pipeline (WP-29): venues → reference → ranking → policy → HCS log. See README.md.
import {
  ASSETS,
  CHAIN_KEYS,
  getChain,
  tokensFor,
  type ChainKey,
  type Decision,
  type Issuer,
  type Quote,
  type QuoteRequest,
  type RankedVenue,
  type ReferencePrice,
  type Side,
  type Venue,
} from '@phlux/config';
import { referencePrice, type CheckedReference } from '../reference/crosscheck';
import { rankQuotes, type CashByChain } from '../ranking';
import { evaluate, type PolicyLimits } from '../policy';
import type { ReferenceSource } from '../types.local';
import { logger } from '../logger';
import type { VaultDecisionRecord } from '../hedera/hcs/schema';

export interface PipelineRequest {
  asset: string;
  side: Side;
  notionalUsd: number;
  /** Vault address; its cash per chain feeds the rebalance cost. */
  vault?: `0x${string}`;
}

export interface PipelineDeps {
  venues: () => Promise<Venue[]>;
  references: () => Promise<ReferenceSource[]>;
  /** Omit to skip HCS logging. */
  hcs?: { dryRun: boolean; publish(topicId: string, rec: VaultDecisionRecord): Promise<unknown> };
  topicId?: string;
  cash?: (vault: `0x${string}`) => Promise<CashByChain>;
  policy?: PolicyLimits;
  agentName?: string;
  now?: () => Date;
  venueTimeoutMs?: number;
  hcsTimeoutMs?: number;
}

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

export const DEFAULT_POLICY: PolicyLimits = {
  maxTradeUsdc: 100,
  dailyCapUsdc: 500,
  allowedAssets: ASSETS.map((a) => a.symbol),
  allowedIssuers: ['ondo', 'coinbase', 'robinhood', 'sodax', 'xstocks'],
  maxSlippageBps: 100,
  quoteMaxAgeSec: 30,
  // Chainlink equity feeds push on 0.5% deviation or a 24 h heartbeat (config/src/feeds.ts), so an
  // hour-old round is normal; the policy module's 120 s default would always answer `wait`.
  refMaxAgeSec: 86_400,
  // Tokenized stocks trade on-chain 24/7. POLICY_ALLOW_MARKET_CLOSED=true lets the agent trade on
  // nights/weekends against the last close (premium check still applies); unset = wait for the open.
  allowMarketClosed: process.env.POLICY_ALLOW_MARKET_CLOSED === 'true',
};

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Quotes this far from the reference (bps) are dropped as outliers. Env: MAX_QUOTE_DIVERGENCE_BPS. */
export function maxQuoteDivergenceBps(env: Record<string, string | undefined> = process.env) {
  const n = Number(env.MAX_QUOTE_DIVERGENCE_BPS);
  return env.MAX_QUOTE_DIVERGENCE_BPS && Number.isFinite(n) && n > 0 ? n : 1000;
}

/** Splits quotes into those within `maxBps` of the reference and outliers. No reference: keep all. */
export function dropOutliers(quotes: Quote[], refPrice: number | null, maxBps: number) {
  const kept: Quote[] = [];
  const outliers: { quote: Quote; pct: number }[] = [];
  for (const q of quotes) {
    const bps = refPrice ? (Math.abs(q.avgPrice - refPrice) / refPrice) * 10_000 : 0;
    if (refPrice && !(bps <= maxBps)) outliers.push({ quote: q, pct: bps / 100 });
    else kept.push(q);
  }
  return { kept, outliers };
}

const units = (x: number, decimals: number) => BigInt(Math.floor(x * 10 ** decimals)).toString();
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One venue × chain × issuer-token request per tradeable chain the venue supports. */
function venueJobs(
  req: PipelineRequest,
  venues: Venue[],
  ref: CheckedReference | null,
  slippageBps: number,
) {
  return CHAIN_KEYS.filter((c) => getChain(c).tradeable).flatMap((chain) =>
    venues
      .filter((v) => v.supports(chain))
      .flatMap((venue) =>
        tokensFor(req.asset, chain).map((token) => {
          const build = (): QuoteRequest => {
            if (req.side === 'sell' && !ref)
              throw new Error('sell needs a reference price to size the order');
            const amountIn =
              req.side === 'buy'
                ? units(req.notionalUsd, getChain(chain).cash?.decimals ?? 6)
                : units(req.notionalUsd / ref!.price, token.decimals);
            return {
              asset: req.asset,
              token,
              side: req.side,
              notionalUsd: req.notionalUsd,
              amountIn,
              slippageBps,
            };
          };
          return { venue, chain, token, build };
        }),
      ),
  );
}

const toRow = (r: RankedVenue): RankedRow => ({
  rank: r.rank,
  venue: r.quote.venue,
  chain: r.quote.chain,
  issuer: r.quote.token.issuer,
  token: r.quote.token.symbol,
  avgPrice: r.quote.avgPrice,
  gasUsd: r.quote.gasUsd,
  rebalanceCostUsd: Number.isFinite(r.rebalanceCostUsd) ? r.rebalanceCostUsd : null,
  effectivePrice: Number.isFinite(r.effectivePrice) ? r.effectivePrice : null,
  ...(r.premiumBps !== undefined ? { premiumBps: r.premiumBps } : {}),
  reasons: r.reasons,
});

/** Deterministic human-readable reasoning from ranking + policy reasons (no LLM). */
export function explain(
  ranked: RankedVenue[],
  policyReasons: string[],
  decision: Decision,
  notes: string[],
): string[] {
  const [best] = ranked;
  const out: string[] = [];
  if (best) {
    const head = best.reasons[0]?.replace(/^([^:]+): /, '$1 wins: ') ?? '';
    out.push(`${head} (all-in, after fees)`);
    out.push(...ranked.flatMap((r) => r.reasons.filter((s) => / dominates at /.test(s))));
  }
  out.push(...notes, `decision: ${decision}`, ...policyReasons);
  return out;
}

/** Illustrative rows used only when no live venue answered. Not market data. */
function mockRows(asset: string): RankedRow[] {
  const row = (rank: number, venue: string, chain: ChainKey, px: number): RankedRow => ({
    rank,
    venue,
    chain,
    issuer: 'ondo',
    token: asset,
    avgPrice: px,
    gasUsd: 0,
    rebalanceCostUsd: 0,
    effectivePrice: px,
    reasons: ['mock: no live venue quote available'],
  });
  return [row(1, 'uniswap', 'base', 100), row(2, 'sodax', 'hedera', 100.25)];
}

export async function quotePipeline(
  req: PipelineRequest,
  deps: PipelineDeps,
): Promise<PipelineResponse> {
  const now = deps.now ?? (() => new Date());
  const policy = deps.policy ?? DEFAULT_POLICY;
  const venueMs = deps.venueTimeoutMs ?? 8_000;
  const asset = req.asset.toUpperCase();
  const r = { ...req, asset };

  const [venues, sources] = await Promise.all([deps.venues(), deps.references()]);
  const refP = withTimeout(referencePrice(asset, sources), venueMs, 'reference').catch(() => null);
  const cashP =
    r.vault && deps.cash
      ? withTimeout(deps.cash(r.vault), venueMs, 'vault cash').catch(() => null)
      : null;
  // Buys quote in parallel with the reference; sells need it first to size the order.
  const ref0 = r.side === 'sell' ? await refP : null;
  const jobs = venueJobs(r, venues, ref0, policy.maxSlippageBps);
  const settled = await Promise.allSettled(
    jobs.map((j) =>
      withTimeout(
        Promise.resolve().then(() => j.venue.quote(j.build())),
        venueMs,
        `${j.venue.kind} ${j.chain}`,
      ),
    ),
  );
  const [ref, cash] = await Promise.all([refP, cashP]);

  const allQuotes: Quote[] = [];
  const errors: PipelineResponse['errors'] = [];
  settled.forEach((s, i) => {
    const j = jobs[i]!;
    if (s.status === 'fulfilled') allQuotes.push(s.value);
    else
      errors.push({
        venue: j.venue.kind,
        chain: j.chain,
        token: j.token.symbol,
        error: errMsg(s.reason),
      });
  });

  // Thin or broken pools quote far from the reference; report them as errors, never rank them.
  const maxBps = maxQuoteDivergenceBps();
  const { kept: quotes, outliers } = dropOutliers(allQuotes, ref?.price ?? null, maxBps);
  const pctFmt = (pct: number) => Math.round(pct).toLocaleString('en-US');
  for (const { quote: q, pct } of outliers)
    errors.push({
      venue: q.venue,
      chain: q.chain,
      token: q.token.symbol,
      error: `price ${pctFmt(pct)}% off reference (thin pool?)`,
    });
  const outlierNotes = outliers.map(
    ({ quote: q, pct }) =>
      `dropped ${q.venue} · ${q.chain} · ${q.token.symbol}: $${q.avgPrice.toFixed(2)} is ${pctFmt(pct)}% off the $${ref!.price.toFixed(2)} reference (limit ${maxBps} bps; thin pool?)`,
  );

  const reference = ref
    ? {
        price: ref.price,
        source: ref.source,
        marketOpen: ref.marketOpen,
        ...(ref.divergenceBps !== null ? { divergenceBps: ref.divergenceBps } : {}),
      }
    : null;
  const base = {
    asset,
    side: r.side,
    notionalUsd: r.notionalUsd,
    reference,
    errors,
    quotedAt: now().toISOString(),
  };

  if (quotes.length === 0) {
    return {
      ...base,
      source: 'mock',
      ranked: mockRows(asset),
      decision: 'wait',
      hcs: { status: 'skipped' },
      reasons: [
        'mock: no live venue quote available; rows are illustrative, not market data',
        ...outlierNotes,
      ],
    };
  }

  // No vault => every chain counts as funded, so rebalance cost is left out (said in reasons).
  const notes: string[] = [...outlierNotes];
  let cashByChain: CashByChain;
  if (cash) cashByChain = cash;
  else {
    cashByChain = Object.fromEntries(CHAIN_KEYS.map((c) => [c, r.notionalUsd]));
    notes.push(
      r.vault
        ? 'vault cash read failed: rebalance cost not included'
        : 'no vault given: rebalance cost not included (cash assumed on every chain)',
    );
  }
  const ranked = rankQuotes({ quotes, reference: ref, cashByChain, sizeUsd: r.notionalUsd });
  const refs: ReferencePrice[] = ref
    ? [
        ref,
        ...(ref.secondary
          ? [
              {
                asset,
                price: ref.secondary.price,
                source: ref.secondary.source,
                updatedAt: ref.updatedAt,
                marketOpen: null,
              },
            ]
          : []),
      ]
    : [];
  const ev = evaluate({
    policy,
    intent: { asset, side: r.side, notionalUsd: r.notionalUsd },
    ranked,
    reference: refs,
    spentTodayUsd: 0,
    now: now(),
    paused: false,
  });
  const reasons = explain(ranked, ev.reasons, ev.decision, notes);

  const record: VaultDecisionRecord = {
    v: 1,
    agent: deps.agentName ?? 'phlux.eth',
    ts: base.quotedAt,
    intent: `${r.side} $${r.notionalUsd} ${asset}`,
    reference: {
      src: ref?.source ?? 'none',
      px: ref?.price ?? 0,
      marketOpen: ref?.marketOpen ?? null,
    },
    quotes: ranked.map((v) => ({
      chain: v.quote.chain,
      venue: v.quote.venue,
      px: v.quote.avgPrice,
      gasUsd: v.quote.gasUsd,
      effective: Number.isFinite(v.effectivePrice) ? v.effectivePrice : -1,
    })),
    decision: ev.decision,
    ...(ev.venue ? { chain: ev.venue.quote.chain } : {}),
    reasoning: reasons.join('; '),
    txHashes: [],
    // Ties the decision to the user's vault so their Portfolio timeline can filter it (WP-39).
    ...(r.vault ? { vault: r.vault } : {}),
  };
  return {
    ...base,
    source: 'live',
    ranked: ranked.map(toRow),
    decision: ev.decision,
    reasons,
    hcs: logDecision(deps, record),
  };
}

/** Fire-and-forget: never awaited, never throws, bounded by a timeout. */
function logDecision(deps: PipelineDeps, record: VaultDecisionRecord): PipelineResponse['hcs'] {
  const { hcs } = deps;
  if (!hcs) return { status: 'skipped' };
  const topicId = deps.topicId ?? (hcs.dryRun ? '0.0.0' : undefined);
  if (!topicId) return { status: 'skipped' };
  void withTimeout(
    Promise.resolve().then(() => hcs.publish(topicId, record)),
    deps.hcsTimeoutMs ?? 10_000,
    'hcs publish',
  ).catch((err) => logger.warn({ err: errMsg(err), topicId }, 'hcs decision log failed'));
  return { topicId, status: hcs.dryRun ? 'dry-run' : 'logged' };
}
