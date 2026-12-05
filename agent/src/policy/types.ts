// Policy-engine types (WP-14). Local until stable; candidates to move to @phlux/config.
import type { Decision, PolicyConfig, RankedVenue, ReferencePrice, Side } from '@phlux/config';

/** Every reason the engine can block or defer a trade. */
export const VIOLATIONS = [
  'PAUSED',
  'ASSET_NOT_ALLOWED',
  'ISSUER_NOT_ALLOWED',
  'OVER_TRADE_CAP',
  'OVER_DAILY_CAP',
  'SLIPPAGE_TOO_HIGH',
  'QUOTE_STALE',
  'REF_DIVERGENT',
  'REF_STALE',
  'MARKET_CLOSED',
  'PREMIUM_TOO_HIGH',
] as const;
export type Violation = (typeof VIOLATIONS)[number];

/** PolicyConfig plus the off-chain guardrails and the vault's bridge cap. */
export interface PolicyLimits extends PolicyConfig {
  /** Vault `dailyBridgeCapUsdc`; default 0 (no agent bridging). */
  dailyBridgeCapUsdc?: number;
  /** Max Chainlink/Pyth disagreement; default 50 bps. */
  maxRefDivergenceBps?: number;
  /** Max reference age; default 120 s. */
  refMaxAgeSec?: number;
  /** Max premium (buy) / discount (sell) vs reference; default 100 bps. */
  maxPremiumBps?: number;
  /**
   * Trade tokenized stocks on-chain while the US market is closed (nights, weekends). The premium
   * check still runs against the last close, and the reference may be up to `closedRefMaxAgeSec` old.
   * Default false: MARKET_CLOSED defers the trade.
   */
  allowMarketClosed?: boolean;
  /** Max reference age while the market is closed and `allowMarketClosed` is on; default 72 h (a weekend). */
  closedRefMaxAgeSec?: number;
}

export interface TradeIntent {
  asset: string;
  side: Side;
  notionalUsd: number;
  /** Market/reference problems escalate to the owner instead of waiting. */
  urgent?: boolean;
  /** Owner approved this trade: it runs via `ownerExecute`, which skips caps and pause. */
  ownerApproved?: boolean;
}

export interface EvaluateInput {
  policy: PolicyLimits;
  intent: TradeIntent;
  /** Ranked venues; the one with the lowest `rank` is evaluated. */
  ranked: RankedVenue[];
  /** All reference prices fetched for the asset (e.g. Chainlink + Pyth). */
  reference: ReferencePrice[];
  /** USDC the agent already spent via `execute` in day `spentDay`. */
  spentTodayUsd: number;
  /** UTC day index of `spentTodayUsd` (see `dayIndex`). If it is not today, spend resets to 0. */
  spentDay?: number;
  now: Date;
  paused: boolean;
}

export interface Evaluation {
  decision: Decision;
  reasons: string[];
  violations: Violation[];
  /** Set when decision is `execute`: which vault entry point to use. */
  executor?: 'agent' | 'owner';
  /** The venue evaluated, if any. */
  venue?: RankedVenue;
}

/** Mirrors `PhluxVault.Policy` (USDC base units, 6 decimals). */
export interface VaultPolicy {
  maxTradeUsdc: bigint;
  dailyCapUsdc: bigint;
  dailyBridgeCapUsdc: bigint;
}
