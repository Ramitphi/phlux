// Policy engine (WP-14): pure, deterministic pre-trade checks that mirror PhluxVault's onchain
// policy (contracts/src/PhluxVault.sol) plus off-chain market/reference guardrails.
import type { Decision } from '@phlux/config';
import type { EvaluateInput, Evaluation, PolicyLimits, VaultPolicy, Violation } from './types';

export * from './types';

const SECONDS_PER_DAY = 86_400;
const USDC_DECIMALS = 6;
const DEFAULTS = {
  maxRefDivergenceBps: 50,
  refMaxAgeSec: 120,
  maxPremiumBps: 100,
  dailyBridgeCapUsdc: 0,
  closedRefMaxAgeSec: 72 * 3_600,
};

const HARD: Violation[] = ['PAUSED', 'ASSET_NOT_ALLOWED', 'ISSUER_NOT_ALLOWED'];
const CAP: Violation[] = ['OVER_TRADE_CAP', 'OVER_DAILY_CAP'];

/** UTC day index, identical to the vault's `currentDay()`: `block.timestamp / 1 days`. */
export function dayIndex(now: Date): number {
  return Math.floor(Math.floor(now.getTime() / 1000) / SECONDS_PER_DAY);
}

/** USD amount → USDC base units (6 decimals), rounded to the nearest unit. */
export function toUsdcUnits(usd: number): bigint {
  if (!Number.isFinite(usd) || usd < 0) throw new Error(`invalid USDC amount: ${usd}`);
  return BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
}

/** Maps the agent policy to the vault's `Policy` struct for `initialize` / `setPolicy`. */
export function toVaultPolicy(policy: PolicyLimits): VaultPolicy {
  return {
    maxTradeUsdc: toUsdcUnits(policy.maxTradeUsdc),
    dailyCapUsdc: toUsdcUnits(policy.dailyCapUsdc),
    dailyBridgeCapUsdc: toUsdcUnits(policy.dailyBridgeCapUsdc ?? DEFAULTS.dailyBridgeCapUsdc),
  };
}

const ageSec = (iso: string, now: Date) => (now.getTime() - Date.parse(iso)) / 1000;

/**
 * Decide what to do with a trade intent. Precedence: reject (hard) > escalate (caps) >
 * wait (market/reference; escalate if urgent) > execute. All violations are always reported.
 */
export function evaluate(input: EvaluateInput): Evaluation {
  const { policy, intent, ranked, reference, now } = input;
  const lim = { ...DEFAULTS, ...policy };
  const violations: Violation[] = [];
  const reasons: string[] = [];
  const flag = (v: Violation, why: string) => {
    violations.push(v);
    reasons.push(`${v}: ${why}`);
  };

  const venue = [...ranked].sort((a, b) => a.rank - b.rank)[0];
  const owner = intent.ownerApproved === true;

  // Hard: mirrors whenNotPaused + allowedToken. ownerExecute works while paused.
  if (input.paused && !owner) flag('PAUSED', 'vault is paused by the owner');
  if (!policy.allowedAssets.includes(intent.asset)) flag('ASSET_NOT_ALLOWED', `${intent.asset} not in allowlist`);
  if (venue && !policy.allowedIssuers.includes(venue.quote.token.issuer)) {
    flag('ISSUER_NOT_ALLOWED', `issuer ${venue.quote.token.issuer} not in allowlist`);
  }

  // Caps: mirrors _spendUsdc, which only applies when tokenIn == USDC (buys). Owner path skips them.
  if (intent.side === 'buy' && !owner) {
    const amount = toUsdcUnits(intent.notionalUsd);
    const { maxTradeUsdc, dailyCapUsdc } = toVaultPolicy(policy);
    const sameDay = input.spentDay === undefined || input.spentDay === dayIndex(now);
    const spent = (sameDay ? toUsdcUnits(input.spentTodayUsd) : 0n) + amount;
    if (amount > maxTradeUsdc) flag('OVER_TRADE_CAP', `${intent.notionalUsd} > ${policy.maxTradeUsdc} USDC per trade`);
    if (spent > dailyCapUsdc) flag('OVER_DAILY_CAP', `day total ${Number(spent) / 1e6} > ${policy.dailyCapUsdc} USDC`);
  }

  // Quote.
  if (venue) {
    const q = venue.quote;
    const expired = q.expiresAt !== undefined && Date.parse(q.expiresAt) <= now.getTime();
    if (expired || ageSec(q.quotedAt, now) > policy.quoteMaxAgeSec) flag('QUOTE_STALE', `${q.venue} quote on ${q.chain}`);
    if ((q.priceImpactBps ?? 0) > policy.maxSlippageBps) {
      flag('SLIPPAGE_TOO_HIGH', `${q.priceImpactBps} bps > ${policy.maxSlippageBps} bps`);
    }
    if (venue.premiumBps !== undefined) {
      const cost = intent.side === 'buy' ? venue.premiumBps : -venue.premiumBps;
      if (cost > lim.maxPremiumBps) flag('PREMIUM_TOO_HIGH', `${cost} bps vs reference > ${lim.maxPremiumBps} bps`);
    }
  } else {
    reasons.push('no venue quotes available');
  }

  // Reference. Off-hours trading (allowMarketClosed) accepts the last close as the reference.
  const marketClosed = reference.some((r) => r.marketOpen === false);
  const offHours = marketClosed && policy.allowMarketClosed === true;
  const refMaxAge = offHours ? Math.max(lim.refMaxAgeSec, lim.closedRefMaxAgeSec) : lim.refMaxAgeSec;
  const stale = reference.filter((r) => ageSec(r.updatedAt, now) > refMaxAge);
  if (reference.length === 0 || stale.length > 0) {
    flag('REF_STALE', reference.length === 0 ? 'no reference price' : `stale: ${stale.map((r) => r.source).join(', ')}`);
  }
  if (reference.length >= 2) {
    const px = reference.map((r) => r.price);
    const lo = Math.min(...px);
    const divBps = ((Math.max(...px) - lo) / lo) * 10_000;
    if (divBps > lim.maxRefDivergenceBps) flag('REF_DIVERGENT', `${divBps.toFixed(1)} bps > ${lim.maxRefDivergenceBps} bps`);
  }
  if (offHours) reasons.push('market closed: trading on-chain against the last close (allowed by policy)');
  else if (marketClosed) flag('MARKET_CLOSED', 'reference reports market closed');

  let decision: Decision;
  if (violations.some((v) => HARD.includes(v))) decision = 'reject';
  else if (violations.some((v) => CAP.includes(v))) decision = 'escalate';
  else if (violations.length > 0 || !venue) decision = intent.urgent ? 'escalate' : 'wait';
  else decision = 'execute';

  return {
    decision,
    reasons,
    violations,
    ...(decision === 'execute' ? { executor: owner ? 'owner' : 'agent' } : {}),
    ...(venue ? { venue } : {}),
  };
}
