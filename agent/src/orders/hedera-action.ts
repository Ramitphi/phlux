// WP-51: admin-triggered Hedera buy. The agent decides (full quote pipeline + policy), then, if the
// policy says execute, associates its own account with the stock token and buys it on SODAX/Hedera.
// Transport-free: live wiring is ./hedera-action-live.ts, the route is api/hedera-action.
import type { DecisionRecord, Quote } from '@phlux/config';
import type { PublishInput } from '../hedera/hcs';
import type { PipelineResponse } from '../pipeline';
import type { AssociationStatus } from '../venues/sodax';
import { isLive } from '../live';

export interface ActionConfig {
  live: boolean;
  maxUsd: number;
  maxCallsPerDay: number;
  network: 'mainnet' | 'testnet';
  accountId?: string;
}

export function actionConfig(env: Record<string, string | undefined>): ActionConfig {
  const max = Number(env.HEDERA_ACTION_MAX_USD);
  return {
    live: isLive('HEDERA_ACTION_LIVE', env),
    maxUsd: env.HEDERA_ACTION_MAX_USD && Number.isFinite(max) && max > 0 ? max : 5,
    maxCallsPerDay: 3,
    network: env.HEDERA_NETWORK === 'testnet' ? 'testnet' : 'mainnet',
    accountId: env.HEDERA_ACCOUNT_ID?.trim() || undefined,
  };
}

export interface ActionDeps {
  /** Full pipeline (all venues) + the executable SODAX/Hedera quote captured from it. */
  quote(asset: string, notionalUsd: number): Promise<{ quote?: Quote; pipeline: PipelineResponse }>;
  checkAssociation(accountId: string, tokenId: string): Promise<AssociationStatus>;
  /** TokenAssociateTransaction from the agent account; returns the Hedera tx id. */
  associate(tokenId: string): Promise<string>;
  /** Existing SODAX live path (orders/live.ts execute) delivering to `recipient`. */
  execute(quote: Quote, recipient: string): Promise<{ txIds: string[] }>;
  publish(msg: PublishInput): Promise<{ url?: string; sequenceNumber?: number } | undefined>;
  record(p: PipelineResponse, recipient: string): DecisionRecord;
  sleep?: (ms: number) => Promise<void>;
}

/** "0.0.1@12.34" → "0.0.1-12-34" (the form HashScan and the mirror node use). */
const txPath = (id: string) =>
  id.startsWith('0x') ? id : id.replace('@', '-').replace(/\.(\d+)$/, '-$1');
export const hashscanTxUrl = (network: string, id: string) =>
  `https://hashscan.io/${network}/transaction/${txPath(id)}`;

export interface ActionResult {
  status: 'dry-run' | 'filled' | 'not-executed' | 'failed';
  live: boolean;
  asset: string;
  notionalUsd: number;
  recipient: string;
  decision: PipelineResponse['decision'];
  reasons: string[];
  ranked: PipelineResponse['ranked'];
  plan: string[];
  association?: { status: 'already' | 'needed' | 'sent'; txId?: string; url?: string };
  swap?: { txIds: string[]; urls: string[] };
  hcs?: { url?: string; sequenceNumber?: number };
  error?: string;
}

/** Per-instance daily counter of live calls (dry runs are free). */
export class CallBudget {
  private day = '';
  private used = 0;
  constructor(private readonly max: number) {}
  take(now: Date): boolean {
    const d = now.toISOString().slice(0, 10);
    if (d !== this.day) [this.day, this.used] = [d, 0];
    if (this.used >= this.max) return false;
    this.used++;
    return true;
  }
}

export async function runHederaAction(
  req: { asset: string; notionalUsd: number; tokenId: string },
  cfg: ActionConfig,
  deps: ActionDeps,
): Promise<ActionResult> {
  const recipient = cfg.accountId!;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const { quote, pipeline } = await deps.quote(req.asset, req.notionalUsd);
  const best = pipeline.ranked[0];
  const hederaBest = best?.venue === 'sodax' && best.chain === 'hedera';
  const reasons = [
    ...pipeline.reasons,
    hederaBest
      ? 'SODAX on Hedera is also the cheapest venue'
      : `Hedera is not the cheapest venue (best: ${best ? `${best.venue} · ${best.chain}` : 'none'}); this action deliberately buys on Hedera to hold a Hedera position for the agent`,
  ];
  const base = {
    live: cfg.live,
    asset: req.asset,
    notionalUsd: req.notionalUsd,
    recipient,
    decision: pipeline.decision,
    reasons,
    ranked: pipeline.ranked,
  };
  if (pipeline.decision !== 'execute' || !quote) {
    const why = !quote ? 'no executable SODAX/Hedera quote' : `policy decided ${pipeline.decision}`;
    const result: ActionResult = { ...base, status: 'not-executed', plan: [`no trade: ${why}`] };
    if (cfg.live) {
      const rec = deps.record(pipeline, recipient);
      const r = await deps
        .publish({ ...rec, reasoning: reasons.join('; ') })
        .catch(() => undefined);
      result.hcs = r && { url: r.url, sequenceNumber: r.sequenceNumber };
    }
    return result;
  }

  const assoc = await deps.checkAssociation(recipient, req.tokenId);
  if (!assoc.ready && assoc.reason !== 'not_associated')
    return { ...base, status: 'failed', plan: [], error: `cannot associate: ${assoc.reason}` };
  const plan = [
    ...(assoc.ready ? [] : [`TokenAssociateTransaction ${recipient} ↔ ${req.tokenId}`]),
    `SODAX intent: ${(quote.raw as { inputSymbol?: string })?.inputSymbol ?? 'cash'} → ${req.asset} (${req.tokenId}), $${req.notionalUsd}, deliver to ${recipient}`,
    'log decision + tx ids to HCS',
  ];
  const association: ActionResult['association'] = { status: assoc.ready ? 'already' : 'needed' };
  if (!cfg.live) return { ...base, status: 'dry-run', plan, association };

  const urls = (ids: string[]) => ids.map((id) => hashscanTxUrl(cfg.network, id));
  let result: ActionResult;
  try {
    if (!assoc.ready) {
      const txId = await deps.associate(req.tokenId);
      Object.assign(association, { status: 'sent', txId, url: urls([txId])[0] });
      // executeIntent re-checks association on the mirror node, which lags consensus by seconds.
      for (let i = 0; i < 10; i++) {
        if ((await deps.checkAssociation(recipient, req.tokenId)).ready) break;
        await sleep(2_000);
      }
    }
    const { txIds } = await deps.execute(quote, recipient);
    result = { ...base, status: 'filled', plan, association, swap: { txIds, urls: urls(txIds) } };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    result = { ...base, status: 'failed', plan, association, error };
  }
  const txHashes = [association.txId, ...(result.swap?.txIds ?? [])].filter(Boolean) as string[];
  const rec = deps.record(pipeline, recipient);
  const r = await deps
    .publish({
      ...rec,
      decision: result.status === 'filled' ? 'execute' : 'reject',
      chain: 'hedera',
      reasoning: [...reasons, ...(result.error ? [`execution failed: ${result.error}`] : [])].join(
        '; ',
      ),
      txHashes,
    })
    .catch(() => undefined);
  result.hcs = r && { url: r.url, sequenceNumber: r.sequenceNumber };
  return result;
}
