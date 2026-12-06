// Pay-and-deliver orders (WP-31): price, caps, idempotency and the execute → deliver → log/refund
// flow. Design: spikes/wp-26-x402/README.md §Pay-and-deliver. Transport-free; the route is api/orders.
import type { DecisionRecord, Quote } from '@phlux/config';
import type { PublishInput } from '../hedera/hcs';
import { isLive } from '../live';

export interface OrderConfig {
  live: boolean;
  minUsd: number;
  maxUsd: number;
  dailyCapUsd: number;
  feeBps: number;
  minFeeUsd: number;
  network: 'mainnet' | 'testnet';
}

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : d;
};

export function orderConfig(env: Record<string, string | undefined> = process.env): OrderConfig {
  return {
    live: isLive('ORDERS_LIVE', env),
    minUsd: 2, // SODAX minimum (venues/sodax MIN_ORDER_USD)
    maxUsd: Math.min(num(env.ORDERS_MAX_USD, 25), 100),
    dailyCapUsd: num(env.ORDERS_DAILY_CAP_USD, 100),
    feeBps: num(env.ORDERS_FEE_BPS, 50),
    minFeeUsd: num(env.ORDERS_MIN_FEE_USD, 0.05),
    network: env.HEDERA_NETWORK === 'testnet' ? 'testnet' : 'mainnet',
  };
}

const cents = (x: number) => Math.ceil(x * 100 - 1e-9) / 100;
export const feeUsd = (notional: number, cfg: OrderConfig) =>
  cents(Math.max((notional * cfg.feeBps) / 10_000, cfg.minFeeUsd));
/** x402 DynamicPrice: what the payer is charged (notional + service fee). */
export const orderPriceUsd = (notional: number, cfg: OrderConfig) =>
  cents(notional + feeUsd(notional, cfg));

export const hashscanTx = (network: string, txId: string) =>
  `https://hashscan.io/${network}/transaction/${txId}`;

/** What the payer sent, decoded from the x402 payment header. */
export interface PaymentInfo {
  payer: string;
  /** Hedera tx id of the signed payment (idempotency key). */
  txId: string;
  /** '0.0.0' = HBAR (tinybars), else HTS token id (base units). */
  asset: string;
  amount: string;
  /** True when funds already reached the agent (x402 `upfront` flow); only then is a refund owed. */
  settled: boolean;
}

export interface OrderRequest {
  asset: string;
  notionalUsd: number;
  recipient: string;
}

export interface OrderDeps {
  cfg: OrderConfig;
  /** SODAX buy delivering straight to `recipient` (executeIntent with dstAddress = recipient). */
  execute(quote: Quote, recipient: string, dryRun: boolean): Promise<{ txIds: string[] }>;
  refund(p: PaymentInfo): Promise<string>;
  publish(msg: PublishInput): Promise<unknown>;
  agentName?: string;
  now?: () => Date;
}

export interface OrderResult {
  status: 'filled' | 'dry-run' | 'failed' | 'refunded' | 'refund_failed';
  dryRun: boolean;
  order: OrderRequest & { feeUsd: number; priceUsd: number; venue: 'sodax'; chain: 'hedera' };
  payment: PaymentInfo;
  txIds: string[];
  links: string[];
  error?: string;
  refundTxId?: string;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** In-memory state: daily spend and idempotency (per instance; see provenance follow-ups). */
export class OrderBook {
  private readonly done = new Map<string, OrderResult>();
  private readonly inflight = new Set<string>();
  private spent = { day: '', usd: 0 };

  get(txId: string) {
    return this.done.get(txId);
  }
  /** False if this payment is already being executed (concurrent replay). */
  claim(txId: string) {
    if (this.inflight.has(txId) || this.done.has(txId)) return false;
    this.inflight.add(txId);
    return true;
  }
  put(r: OrderResult) {
    this.done.set(r.payment.txId, r);
    this.inflight.delete(r.payment.txId);
  }
  spentToday(now: Date) {
    const day = now.toISOString().slice(0, 10);
    if (this.spent.day !== day) this.spent = { day, usd: 0 };
    return this.spent.usd;
  }
  addSpend(now: Date, usd: number) {
    this.spentToday(now);
    this.spent.usd += usd;
  }
}

/** Caps check run before asking for payment. Returns an error message or null. */
export function capError(req: OrderRequest, cfg: OrderConfig, book: OrderBook, now: Date) {
  if (req.notionalUsd < cfg.minUsd) return `minimum order is $${cfg.minUsd}`;
  if (req.notionalUsd > cfg.maxUsd) return `maximum order is $${cfg.maxUsd} (ORDERS_MAX_USD)`;
  if (book.spentToday(now) + req.notionalUsd > cfg.dailyCapUsd)
    return `daily cap of $${cfg.dailyCapUsd} reached (ORDERS_DAILY_CAP_USD)`;
  return null;
}

/** After payment verified: buy + deliver, log decision + ledger to HCS, refund on failure. */
export async function runOrder(
  req: OrderRequest,
  quote: Quote,
  record: DecisionRecord,
  payment: PaymentInfo,
  deps: OrderDeps,
  book: OrderBook,
): Promise<OrderResult> {
  const prior = book.get(payment.txId);
  if (prior) return prior;
  const { cfg } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const dryRun = !cfg.live;
  const fee = feeUsd(req.notionalUsd, cfg);
  const base = {
    dryRun,
    order: {
      ...req,
      feeUsd: fee,
      priceUsd: orderPriceUsd(req.notionalUsd, cfg),
      venue: 'sodax' as const,
      chain: 'hedera' as const,
    },
    payment,
  };
  if (!book.claim(payment.txId)) {
    // Same signed payment already executing: refuse (non-2xx, so x402 does not settle it twice).
    return { ...base, status: 'failed', txIds: [], links: [], error: 'payment already in flight' };
  }
  const link = (ids: string[]) => ids.map((id) => hashscanTx(cfg.network, id));
  const ts = now.toISOString();
  const ledger = (type: 'revenue' | 'cost', amount: number) =>
    ({
      v: 1,
      kind: 'ledger',
      ts,
      type,
      amount: amount.toFixed(6),
      token: 'USD',
      counterparty: type === 'revenue' ? payment.payer : 'sodax',
      ref: payment.txId,
    }) as const;
  const log = (msgs: PublishInput[]) =>
    Promise.allSettled(msgs.map((m) => deps.publish(m))).then(() => undefined);

  let result: OrderResult;
  try {
    const { txIds } = await deps.execute(quote, req.recipient, dryRun);
    if (!dryRun) book.addSpend(now, req.notionalUsd);
    result = { ...base, status: dryRun ? 'dry-run' : 'filled', txIds, links: link(txIds) };
    await log([
      { ...record, ts, decision: 'execute', chain: 'hedera', txHashes: [payment.txId, ...txIds] },
      ledger('revenue', fee),
      ledger('cost', quote.gasUsd),
    ]);
  } catch (e) {
    const error = errMsg(e);
    result = { ...base, status: 'failed', txIds: [], links: [], error };
    if (payment.settled && !dryRun) {
      try {
        const refundTxId = await deps.refund(payment);
        result = { ...result, status: 'refunded', refundTxId, links: link([refundTxId]) };
      } catch (re) {
        result = { ...result, status: 'refund_failed', error: `${error}; refund: ${errMsg(re)}` };
      }
    }
    await log([
      {
        ...record,
        ts,
        decision: 'reject',
        reasoning: `${record.reasoning}; execution failed: ${error}; ${result.status}`,
        txHashes: [payment.txId, ...(result.refundTxId ? [result.refundTxId] : [])],
      },
    ]);
  }
  book.put(result);
  return result;
}
