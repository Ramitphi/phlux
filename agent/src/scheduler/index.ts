// Fund-manager scheduler (WP-18 / WP-56): every run, for each vault, decide hold / relocate /
// rebalance after all costs, move the money when it clears the threshold, and log to HCS. See README.md.
import type { Address, Hex } from 'viem';
import {
  getChain,
  tokensFor,
  type ChainKey,
  type IssuerToken,
  type Quote,
  type QuoteRequest,
  type ReferencePrice,
} from '@phlux/config';
import { relocationOpportunity, type Holding, type RelocationCandidate } from '../ranking';
import { defaultRebalanceCost } from '../ranking/rebalance';
import type { CashByChain } from '../ranking';
import type { ExecuteRequest, ExecuteResult } from '../executor';
import { DEFAULT_POLICY, dropOutliers, maxQuoteDivergenceBps } from '../pipeline';
import type { PolicyLimits } from '../policy';
import type { SchedulerFields, VaultDecisionRecord } from '../hedera/hcs/schema';

export type Action = SchedulerFields['action'];
/** Chains the scheduler trades on (tradeable vault chains with a Uniswap venue). */
export const TRADE_CHAINS = ['base', 'robinhood'] as const satisfies readonly ChainKey[];
/** Vault chains whose idle cash is moved to Base (no stock venue there). */
export const IDLE_CASH_CHAINS = ['arbitrum'] as const satisfies readonly ChainKey[];

export interface VaultRef {
  vault: Address;
  owner?: Address;
}
export interface Balances {
  cash: CashByChain;
  holdings: (Holding & { amount: string })[];
}
export interface BridgeResult {
  status: 'sent' | 'dry_run' | 'failed';
  txHash?: Hex;
  error?: string;
}
/** A past scheduler record for one vault (newest first), from HCS. */
export interface PastRecord {
  ts: string;
  scheduler: SchedulerFields;
}

export interface SchedulerDeps {
  discover(): Promise<{ vaults: VaultRef[]; notes: string[] }>;
  balances(vault: Address): Promise<Balances>;
  quote(req: QuoteRequest): Promise<Quote>;
  reference(asset: string): Promise<ReferencePrice | null>;
  trade(req: ExecuteRequest): Promise<ExecuteResult>;
  bridge(p: {
    vault: Address;
    from: ChainKey;
    to: ChainKey;
    amount: bigint;
    live: boolean;
  }): Promise<BridgeResult>;
  history(vault: Address): Promise<PastRecord[]>;
  publish(rec: VaultDecisionRecord): Promise<void>;
  now?: () => Date;
}

export interface SchedulerConfig {
  minBps: number;
  minUsd: number;
  live: boolean;
  maxVaults: number;
  maxActions: number;
  slippageBps: number;
  pendingTtlMs: number;
  policy: PolicyLimits;
  agentName: string;
}

type Env = Record<string, string | undefined>;
const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v?.trim() && Number.isFinite(n) && n >= 0 ? n : d;
};

export function schedulerConfig(env: Env, dryRun = false): SchedulerConfig {
  return {
    minBps: num(env.REBALANCE_MIN_BPS, 100),
    minUsd: num(env.REBALANCE_MIN_USD, 10),
    live: !dryRun && (env.REBALANCE_LIVE ?? '').trim().toLowerCase() !== 'false',
    maxVaults: 25,
    maxActions: 3,
    slippageBps: DEFAULT_POLICY.maxSlippageBps,
    pendingTtlMs: 6 * 3600_000,
    policy: { ...DEFAULT_POLICY, allowMarketClosed: env.POLICY_ALLOW_MARKET_CLOSED === 'true' },
    agentName: env.AGENT_ENS_NAME?.trim() || 'phlux.eth',
  };
}

export interface VaultSummary {
  vault: Address;
  owner?: Address;
  decision: Action;
  asset?: string;
  numbers?: {
    sell?: { chain: ChainKey; token: string; px: number };
    buy?: { chain: ChainKey; token: string; px: number };
    grossUsd?: number;
    costUsd?: number;
    netUsd?: number;
    netBps?: number;
    cashUsd?: number;
  };
  threshold: { minBps: number; minUsd: number };
  reasons: string[];
  txs: string[];
  errors: string[];
}
export interface RunSummary {
  ranAt: string;
  live: boolean;
  vaults: VaultSummary[];
  actions: number;
  notes: string[];
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const r2 = (n: number) => Math.round(n * 100) / 100;
const cashUnits = (chain: ChainKey, usd: number) =>
  BigInt(Math.floor(usd * 10 ** getChain(chain).cash!.decimals));
const fromCash = (chain: ChainKey, units: string | bigint) =>
  Number(units) / 10 ** getChain(chain).cash!.decimals;

export async function runScheduler(
  cfg: SchedulerConfig,
  deps: SchedulerDeps,
  only?: Address,
): Promise<RunSummary> {
  const now = deps.now ?? (() => new Date());
  const notes: string[] = [];
  let refs: VaultRef[];
  if (only) refs = [{ vault: only }];
  else {
    const d = await deps
      .discover()
      .catch((e) => ({ vaults: [], notes: [`discovery failed: ${errMsg(e)}`] }));
    refs = d.vaults;
    notes.push(...d.notes);
  }
  if (refs.length > cfg.maxVaults) {
    notes.push(`${refs.length} vaults found; capped at ${cfg.maxVaults} this run`);
    refs = refs.slice(0, cfg.maxVaults);
  }
  let actions = 0;
  const take = () => (actions < cfg.maxActions ? (actions++, true) : false);
  const vaults: VaultSummary[] = [];
  for (const ref of refs) {
    const s: VaultSummary = {
      ...ref,
      decision: 'hold',
      threshold: { minBps: cfg.minBps, minUsd: cfg.minUsd },
      reasons: [],
      txs: [],
      errors: [],
    };
    let fields: SchedulerFields = { action: 'hold', live: cfg.live };
    try {
      fields = await vaultStep(cfg, deps, ref, s, take, now);
    } catch (e) {
      s.errors.push(errMsg(e));
      s.reasons.push(`error: ${errMsg(e)}`);
    }
    s.decision = fields.action;
    await deps
      .publish(toRecord(cfg, ref, s, fields, now()))
      .catch((e) => s.errors.push(`hcs: ${errMsg(e)}`));
    vaults.push(s);
  }
  return { ranAt: now().toISOString(), live: cfg.live, vaults, actions, notes };
}

/** Open pending relocation: newest `pending` whose ref has no later done/expired. */
export function openPending(history: PastRecord[]): PastRecord | undefined {
  const closed = new Set<string>();
  for (const h of history) {
    const ref = h.scheduler.ref;
    if (!ref) continue;
    if (h.scheduler.action === 'done' || h.scheduler.action === 'expired') closed.add(ref);
    else if (h.scheduler.action === 'pending' && !closed.has(ref) && h.scheduler.token) return h;
  }
  return undefined;
}

async function vaultStep(
  cfg: SchedulerConfig,
  deps: SchedulerDeps,
  { vault }: VaultRef,
  s: VaultSummary,
  take: () => boolean,
  now: () => Date,
): Promise<SchedulerFields> {
  const base = { live: cfg.live, minBps: cfg.minBps, minUsd: cfg.minUsd };
  const tradeReq = (
    token: IssuerToken,
    side: 'buy' | 'sell',
    notionalUsd: number,
    amountIn: string,
  ): ExecuteRequest => ({
    token,
    vault,
    chain: token.chain,
    side,
    notionalUsd,
    amountIn,
    slippageBps: cfg.slippageBps,
    dryRun: !cfg.live,
    policy: cfg.policy,
  });
  const sent = (r: ExecuteResult, what: string) => {
    if ('txHash' in r && r.txHash) s.txs.push(r.txHash);
    if (r.status === 'sent' && r.simulation.ok) return true;
    if (r.status === 'dry_run' && !cfg.live) return true;
    const why =
      'reasons' in r
        ? r.reasons.join('; ')
        : 'simulation' in r
          ? (r.simulation.revertReason ?? r.status)
          : r.status;
    s.errors.push(`${what}: ${r.status}${why && why !== r.status ? ` (${why})` : ''}`);
    return false;
  };

  // 1. A cross-chain relocation from an earlier run waiting for its cash.
  const pending = openPending(await deps.history(vault).catch(() => []));
  if (pending) {
    const p = pending.scheduler;
    const fields = {
      ...base,
      asset: p.asset,
      chain: p.chain,
      token: p.token,
      ref: p.ref,
      cashUsd: p.cashUsd,
    };
    s.asset = p.asset;
    if (now().getTime() - Date.parse(pending.ts) > cfg.pendingTtlMs) {
      s.reasons.push(
        `pending relocation ${p.ref} older than ${cfg.pendingTtlMs / 3600_000}h: expired, cash stays in the vault`,
      );
      return { ...fields, action: 'expired' };
    }
    const { cash } = await deps.balances(vault);
    const have = cash[p.chain!] ?? 0;
    s.numbers = { cashUsd: r2(have) };
    if (have < 0.95 * (p.cashUsd ?? 0)) {
      s.reasons.push(
        `waiting for bridged cash on ${p.chain}: $${r2(have)} of $${r2(p.cashUsd ?? 0)}`,
      );
      return { ...fields, action: 'pending' };
    }
    if (!take()) {
      s.reasons.push('run action budget used; buy deferred to the next run');
      return { ...fields, action: 'pending' };
    }
    const token = tokensFor(p.asset!, p.chain!).find(
      (t) => t.address.toLowerCase() === p.token!.toLowerCase(),
    );
    if (!token) throw new Error(`pending token ${p.token} not in config`);
    const usd = Math.min(have, p.cashUsd ?? have);
    const ok = sent(
      await deps.trade(tradeReq(token, 'buy', usd, cashUnits(p.chain!, usd).toString())),
      'buy',
    );
    s.reasons.push(
      `cash arrived on ${p.chain} ($${r2(have)}): buy ${token.symbol} for $${r2(usd)}${ok ? '' : ' failed'}`,
    );
    return ok ? { ...fields, action: 'done' } : { ...fields, action: 'pending' };
  }

  // 2. Quote every held stock token (sell) against the same asset elsewhere (buy).
  const { cash, holdings } = await deps.balances(vault);
  const quotes: Quote[] = [];
  let reference: ReferencePrice | null = null;
  for (const h of holdings.filter((x) => x.shares > 0)) {
    const ref = await deps.reference(h.token.asset).catch(() => null);
    reference ??= ref;
    if (ref?.marketOpen === false && !cfg.policy.allowMarketClosed) {
      s.reasons.push(`${h.token.asset}: market closed (POLICY_ALLOW_MARKET_CLOSED unset)`);
      continue;
    }
    const q = (req: QuoteRequest) =>
      deps
        .quote(req)
        .catch(
          (e) => void s.errors.push(`quote ${req.token.chain}/${req.token.symbol}: ${errMsg(e)}`),
        );
    const sell = await q({
      asset: h.token.asset,
      token: h.token,
      side: 'sell',
      notionalUsd: h.shares * (ref?.price ?? 0),
      amountIn: h.amount,
      slippageBps: cfg.slippageBps,
    } as QuoteRequest);
    if (!sell) continue;
    const proceeds = h.shares * sell.avgPrice;
    const alts = TRADE_CHAINS.flatMap((c) => tokensFor(h.token.asset, c)).filter(
      (t) =>
        !(t.chain === h.token.chain && t.address.toLowerCase() === h.token.address.toLowerCase()),
    );
    const buys = await Promise.all(
      alts.map((t) =>
        q({
          asset: t.asset,
          token: t,
          side: 'buy',
          notionalUsd: proceeds,
          amountIn: cashUnits(t.chain, proceeds).toString(),
          slippageBps: cfg.slippageBps,
        } as QuoteRequest),
      ),
    );
    const { kept } = dropOutliers(
      [sell, ...buys.filter((b): b is Quote => !!b)],
      ref?.price ?? null,
      maxQuoteDivergenceBps(),
    );
    const fresh = kept.filter(
      (x) => now().getTime() - Date.parse(x.quotedAt) <= cfg.policy.quoteMaxAgeSec * 1000,
    );
    quotes.push(...fresh);
  }
  const all = relocationOpportunity({
    holdings,
    quotes,
    reference,
    thresholdBps: -Infinity,
    cashByChain: cash,
  });
  const best: RelocationCandidate | undefined = all[0];
  if (best) {
    s.asset = best.asset;
    s.numbers = {
      sell: { chain: best.sell.chain, token: best.sell.token.symbol, px: r2(best.sell.avgPrice) },
      buy: { chain: best.buy.chain, token: best.buy.token.symbol, px: r2(best.buy.avgPrice) },
      grossUsd: r2(best.grossUsd),
      costUsd: r2(best.costUsd),
      netUsd: r2(best.netUsd),
      netBps: Math.round(best.netBps),
    };
  }
  const nums = best
    ? {
        asset: best.asset,
        grossUsd: r2(best.grossUsd),
        costUsd: r2(best.costUsd),
        netUsd: r2(best.netUsd),
        netBps: Math.round(best.netBps),
      }
    : {};
  const clears = best && best.netBps >= cfg.minBps && best.netUsd >= cfg.minUsd;

  // 3. Relocate: sell on A, then buy on B (same chain or B already funded) or bridge + pending.
  if (best && clears) {
    if (!take()) {
      s.reasons.push(
        `relocation clears the threshold but the run action budget (${cfg.maxActions}) is used`,
      );
      return { ...base, ...nums, action: 'hold' };
    }
    s.reasons.push(...best.reasons);
    const A = best.sell.chain;
    const B = best.buy.chain;
    const sell = await deps.trade(
      tradeReq(best.sell.token, 'sell', best.notionalUsd, best.sell.amountIn),
    );
    if (!sent(sell, 'sell') || !('minOut' in sell)) return { ...base, ...nums, action: 'relocate' };
    const proceeds = fromCash(A, sell.minOut);
    if (!cfg.live) {
      const via = A === B || (cash[B] ?? 0) >= proceeds ? '' : ` after bridging ${A}→${B}`;
      s.reasons.push(`plan: then buy ${best.buy.token.symbol} on ${B} for ~$${r2(proceeds)}${via}`);
      return {
        ...base,
        ...nums,
        action: 'relocate',
        chain: B,
        token: best.buy.token.address as Address,
      };
    }
    if (A === B || (cash[B] ?? 0) >= proceeds) {
      const usd = A === B ? proceeds : Math.min(proceeds, cash[B] ?? 0);
      sent(
        await deps.trade(tradeReq(best.buy.token, 'buy', usd, cashUnits(B, usd).toString())),
        'buy',
      );
      return {
        ...base,
        ...nums,
        action: 'relocate',
        chain: B,
        token: best.buy.token.address as Address,
      };
    }
    const br = await deps.bridge({
      vault,
      from: A,
      to: B,
      amount: BigInt(sell.minOut),
      live: cfg.live,
    });
    if (br.txHash) s.txs.push(br.txHash);
    if (br.status === 'failed') {
      s.errors.push(`bridge: ${br.error ?? 'failed'}; proceeds stay on ${A}`);
      return { ...base, ...nums, action: 'relocate' };
    }
    const expected = r2(proceeds - defaultRebalanceCost(A, B, proceeds));
    s.reasons.push(`bridged $${r2(proceeds)} ${A}→${B}; buy when ≥95% of $${expected} arrives`);
    return {
      ...base,
      ...nums,
      action: 'pending',
      chain: B,
      token: best.buy.token.address as Address,
      cashUsd: expected,
      ref: `${vault.slice(0, 10)}-${best.asset}-${now().getTime()}`,
    };
  }

  // 4. Cash rebalance: idle cash on a vault chain with no stock venue moves to Base.
  for (const c of IDLE_CASH_CHAINS) {
    const idle = cash[c] ?? 0;
    const cost = defaultRebalanceCost(c, 'base', idle);
    if (idle >= cfg.minUsd && (cost / idle) * 10_000 <= cfg.minBps && take()) {
      const br = await deps.bridge({
        vault,
        from: c,
        to: 'base',
        amount: cashUnits(c, idle),
        live: cfg.live,
      });
      if (br.txHash) s.txs.push(br.txHash);
      if (br.status === 'failed') s.errors.push(`bridge: ${br.error ?? 'failed'}`);
      s.reasons.push(`idle $${r2(idle)} on ${c} → base (cost ~$${r2(cost)})`);
      return { ...base, action: 'rebalance', chain: 'base', cashUsd: r2(idle), costUsd: r2(cost) };
    }
  }
  s.reasons.push(
    best
      ? `hold: best relocation nets $${r2(best.netUsd)} (${Math.round(best.netBps)} bps) after $${r2(best.costUsd)} costs; needs ≥${cfg.minBps} bps and ≥$${cfg.minUsd}`
      : holdings.some((h) => h.shares > 0)
        ? 'hold: no executable alternative venue quoted'
        : 'hold: no stock positions',
  );
  return { ...base, ...nums, action: 'hold' };
}

function toRecord(
  cfg: SchedulerConfig,
  ref: VaultRef,
  s: VaultSummary,
  f: SchedulerFields,
  at: Date,
): VaultDecisionRecord {
  const n = s.numbers;
  const moved = s.txs.length > 0 && cfg.live;
  return {
    v: 1,
    agent: cfg.agentName,
    ts: at.toISOString(),
    intent: `scheduler ${f.action}${s.asset ? ` ${s.asset}` : ''}`,
    reference: { src: 'none', px: 0, marketOpen: null },
    quotes: [n?.sell, n?.buy]
      .filter((q): q is NonNullable<typeof q> => !!q)
      .map((q) => ({
        chain: q.chain,
        venue: 'uniswap' as const,
        px: q.px,
        gasUsd: 0,
        effective: q.px,
      })),
    // Quote misses (no pool on a venue) are normal; only a failed action or read is a reject.
    decision: moved ? 'execute' : s.errors.some((e) => !e.startsWith('quote ')) ? 'reject' : 'wait',
    ...(f.chain ? { chain: f.chain } : {}),
    reasoning: [
      `${f.action}${cfg.live ? '' : ' (plan only)'}`,
      ...s.reasons,
      ...s.errors.map((e) => `error: ${e}`),
    ].join('; '),
    txHashes: s.txs,
    vault: ref.vault,
    ...(ref.owner ? { owner: ref.owner } : {}),
    scheduler: f,
  };
}
