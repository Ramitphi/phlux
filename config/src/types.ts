// Shared interfaces every Phlux package codes against.
// See docs/ARCHITECTURE.md §2.2 (tools), §2.3 (HCS decision record), §3 (decision model).

export type ChainKey = 'ethereum' | 'base' | 'robinhood' | 'arbitrum' | 'hedera' | 'solana';
export type ChainKind = 'evm' | 'hedera' | 'solana';
export type CashRail = 'cctp' | 'lifi' | 'hashport' | 'none';

/** Token on a specific chain. `address` is a string: EVM hex, Hedera 0.0.x, or Solana base58. */
export interface TokenRef {
  chain: ChainKey;
  address: string;
  decimals: number;
  symbol: string;
}

export interface ChainConfig {
  key: ChainKey;
  /** EVM chain id. Hedera uses its EVM chain id (295); Solana has none (null). */
  chainId: number | null;
  name: string;
  kind: ChainKind;
  rpcUrls: string[];
  explorerUrl: string;
  nativeSymbol: string;
  /**
   * The chain's cash (quote) token the vault holds: USDC on Ethereum/Base/Hedera,
   * USDG on Robinhood Chain (no Circle USDC there). Undefined = no verified cash token.
   */
  cash?: TokenRef;
  cashRail: CashRail;
  /**
   * false = no stock trading: a read-only price reference (Solana) or a cash/vault-only chain
   * (Arbitrum, no stock liquidity per WP-38).
   */
  tradeable: boolean;
}

export type Issuer = 'ondo' | 'coinbase' | 'robinhood' | 'sodax' | 'xstocks';

export interface IssuerToken extends TokenRef {
  /** Underlying asset symbol, e.g. 'GOOGL'. */
  asset: string;
  issuer: Issuer;
  /** URL of the official doc/deployment the address was taken from. */
  source: string;
}

export interface Asset {
  symbol: string;
  name: string;
  tokens: IssuerToken[];
}

export type VenueKind = 'uniswap' | 'sodax' | 'aerodrome' | 'jupiter';
export type Side = 'buy' | 'sell';

export interface QuoteRequest {
  asset: string;
  token: IssuerToken;
  side: Side;
  notionalUsd: number;
  /** Base units, bigint serialised as a decimal string. */
  amountIn: string;
  slippageBps: number;
}

export interface Quote {
  venue: VenueKind;
  chain: ChainKey;
  token: IssuerToken;
  side: Side;
  /** Base units as decimal strings. */
  amountIn: string;
  amountOut: string;
  /** USD per share, slippage included. */
  avgPrice: number;
  gasUsd: number;
  priceImpactBps?: number;
  /** ISO-8601 timestamps. */
  quotedAt: string;
  expiresAt?: string;
  raw?: unknown;
}

export interface RankedVenue {
  quote: Quote;
  /** q_c × (1 + (gas_c + rebal_c) / S), ARCHITECTURE §3. */
  effectivePrice: number;
  /** q_c / P_ref − 1, in bps. */
  premiumBps?: number;
  rebalanceCostUsd: number;
  /** 1 = best. */
  rank: number;
  reasons: string[];
}

export interface TxRequest {
  chain: ChainKey;
  to: string;
  data: string;
  /** Native value in wei, decimal string. */
  value: string;
}

export interface Venue {
  kind: VenueKind;
  supports(chain: ChainKey): boolean;
  quote(req: QuoteRequest): Promise<Quote>;
  buildSwap?(quote: Quote, recipient: string): Promise<TxRequest>;
}

export interface PolicyConfig {
  maxTradeUsdc: number;
  dailyCapUsdc: number;
  allowedAssets: string[];
  allowedIssuers: Issuer[];
  maxSlippageBps: number;
  quoteMaxAgeSec: number;
}

export interface ReferencePrice {
  asset: string;
  price: number;
  /** e.g. 'pyth', 'chainlink'. */
  source: string;
  updatedAt: string;
  /** null = unknown. */
  marketOpen: boolean | null;
}

export type Decision = 'execute' | 'wait' | 'escalate' | 'reject';

/** One HCS decision-log message, schema v1 (ARCHITECTURE §2.3). */
export interface DecisionRecord {
  v: 1;
  /** Agent ENS name, e.g. 'alice.phlux.eth'. */
  agent: string;
  ts: string;
  intent: string;
  reference: { src: string; px: number; marketOpen: boolean | null };
  quotes: { chain: ChainKey; venue: VenueKind; px: number; gasUsd: number; effective: number }[];
  decision: Decision;
  chain?: ChainKey;
  reasoning: string;
  txHashes: string[];
}
