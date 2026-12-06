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
  if (held > 0) return { status: 'skipped', reason: `already holds ${asset} on Hedera` };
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
