// The fund manager's own Hedera position (Hedera bounty: the agent decides and executes a DeFi
// action on Hedera mainnet by itself). On a live scheduler run, if the agent's Hedera account holds
// no GOOGL (SODAX) yet, it runs the Hedera action: full venue pipeline + policy → associate → SODAX
// buy with its own HBAR → one HCS message (shown on the Activity page). Once it holds the token it
// skips, so this runs once, not every 15 minutes. At most one attempt per instance per UTC day.
import { tokensFor } from '@phlux/config';
import {
  actionConfig,
  runHederaAction,
  type ActionConfig,
  type ActionDeps,
  type ActionResult,
} from '../orders/hedera-action';

type Vars = Record<string, string | undefined>;

export type HederaPositionResult =
  | { status: 'skipped'; reason: string }
  | (ActionResult & { trigger: 'scheduler' });

export interface HederaPositionDeps {
  /** Token balance (smallest units) of `tokenId` held by `accountId`; 0 when not associated. */
  balance(accountId: string, tokenId: string, network: string): Promise<number>;
  /**
   * Catch-up for a buy whose HCS log was lost (e.g. the request timed out after the swap): has the
   * topic already got a "hedera position" record, and which txs opened the position.
   */
  logged?(topicId: string, network: string): Promise<boolean>;
  positionTxs?(accountId: string, network: string): Promise<string[]>;
  action(cfg: ActionConfig, vars: Vars): ActionDeps;
  now(): Date;
}

const MIRROR: Record<string, string> = {
  mainnet: 'https://mainnet-public.mirrornode.hedera.com',
  testnet: 'https://testnet.mirrornode.hedera.com',
};

export async function mirrorBalance(accountId: string, tokenId: string, network: string) {
  const url = `${MIRROR[network] ?? MIRROR.mainnet}/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  const body = (await res.json()) as { tokens?: { balance?: number }[] };
  return Number(body.tokens?.[0]?.balance ?? 0);
}

let lastAttemptDay = '';

/** Test hook: forget the per-instance attempt. */
export const resetHederaPosition = () => {
  lastAttemptDay = '';
};

export async function ensureHederaPosition(
  vars: Vars,
  deps: HederaPositionDeps,
  asset = 'GOOGL',
): Promise<HederaPositionResult> {
  const cfg = actionConfig(vars);
  if (!cfg.live) return { status: 'skipped', reason: 'HEDERA_ACTION_LIVE=false' };
  if (!cfg.accountId || !vars.HEDERA_PRIVATE_KEY?.trim())
    return { status: 'skipped', reason: 'Hedera credentials not set' };
  const token = tokensFor(asset, 'hedera').find((t) => t.issuer === 'sodax');
  if (!token) return { status: 'skipped', reason: `${asset} not on SODAX` };
  const held = await deps.balance(cfg.accountId, token.address, cfg.network);
  if (held > 0) return recordIfMissing(vars, cfg, deps, asset, held);
  const day = deps.now().toISOString().slice(0, 10);
  if (lastAttemptDay === day) return { status: 'skipped', reason: 'already attempted today' };
  lastAttemptDay = day;
  const usd = Math.min(Number(vars.HEDERA_POSITION_USD) || 3, cfg.maxUsd);
  const r = await runHederaAction(
    { asset, notionalUsd: Math.max(usd, 2), tokenId: token.address },
    cfg,
    deps.action(cfg, vars),
  );
  return { ...r, trigger: 'scheduler' };
}

export const POSITION_INTENT = (asset: string) => `hedera position ${asset}`;

/** Holds the token already: write the missing HCS record once (real tx ids), otherwise skip. */
async function recordIfMissing(
  vars: Vars,
  cfg: ActionConfig,
  deps: HederaPositionDeps,
  asset: string,
  held: number,
): Promise<HederaPositionResult> {
  const skip = { status: 'skipped' as const, reason: `already holds ${asset} on Hedera` };
  const topicId = vars.HCS_TOPIC_ID?.trim();
  if (!topicId || !deps.logged || !deps.positionTxs || !cfg.accountId) return skip;
  if (await deps.logged(topicId, cfg.network)) return skip;
  const txIds = await deps.positionTxs(cfg.accountId, cfg.network);
  const action = deps.action(cfg, vars);
  const usd = Math.min(Number(vars.HEDERA_POSITION_USD) || 3, cfg.maxUsd);
  const { pipeline } = await action.quote(asset, Math.max(usd, 2));
  const rec = action.record(pipeline, cfg.accountId);
  const units = held / 1e8;
  const r = await action.publish({
    ...rec,
    intent: POSITION_INTENT(asset),
    decision: 'execute',
    chain: 'hedera',
    reasoning: `Fund manager holds its Hedera position: ${units} ${asset} (SODAX) in ${cfg.accountId}, bought with its own HBAR; logged after the buy because the original request timed out before the HCS step`,
    txHashes: txIds,
  });
  return {
    status: 'skipped',
    reason: `already holds ${asset} on Hedera; logged position to HCS${r?.sequenceNumber ? ` #${r.sequenceNumber}` : ''}`,
  };
}

/** Has the topic got a "hedera position" record (last 100 messages)? */
export async function mirrorLogged(topicId: string, network: string): Promise<boolean> {
  const url = `${MIRROR[network] ?? MIRROR.mainnet}/api/v1/topics/${topicId}/messages?limit=100&order=desc`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  const body = (await res.json()) as { messages?: { message: string }[] };
  return (body.messages ?? []).some((m) =>
    Buffer.from(m.message, 'base64').toString('utf8').includes('"intent":"hedera position'),
  );
}

/** The latest TokenAssociate and SODAX (EthereumTransaction) txs of the account. */
export async function mirrorPositionTxs(accountId: string, network: string): Promise<string[]> {
  const base = `${MIRROR[network] ?? MIRROR.mainnet}/api/v1/transactions?account.id=${accountId}&limit=1&order=desc&transactiontype=`;
  const ids: string[] = [];
  for (const type of ['TOKENASSOCIATE', 'ETHEREUMTRANSACTION']) {
    const res = await fetch(base + type);
    if (!res.ok) continue;
    const body = (await res.json()) as { transactions?: { transaction_id: string }[] };
    const id = body.transactions?.[0]?.transaction_id;
    if (id) ids.push(id);
  }
  return ids;
}
