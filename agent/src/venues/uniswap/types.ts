// Local types for the Uniswap Trading API venue (subset of the response we read).
import type { IssuerToken, QuoteRequest } from '@phlux/config';

/** `IssuerToken` plus an optional per-share normalisation (see data.ts SHARES_PER_TOKEN). */
export type UniswapToken = IssuerToken & { sharesPerToken?: number };

/** `QuoteRequest` plus the address that will execute the swap (the user's vault). */
export type UniswapQuoteRequest = QuoteRequest & { token: UniswapToken; swapper?: string };

export interface ApiPool {
  type: string;
  /** v4 only; zero address (or absent) means no hook. */
  hooks?: string;
}

export interface ApiClassicQuote {
  chainId: number;
  swapper: string;
  input: { amount: string; token: string };
  output: { amount: string; token: string; recipient: string; minimumAmount?: string };
  slippage: number;
  /** Percent. Unreliable on hooked v4 pools (spike WP-03). */
  priceImpact?: number;
  gasFeeUSD?: string | number;
  route?: ApiPool[][];
  routeString?: string;
  quoteId?: string;
}

export interface ApiQuoteResponse {
  requestId: string;
  routing: string;
  quote: ApiClassicQuote;
  permitData?: unknown;
}

export interface ApiSwapResponse {
  requestId: string;
  swap: { to: string; from: string; data: string; value: string; chainId: string | number };
}

export type UniswapErrorKind =
  | 'no_route'
  | 'bad_request'
  | 'unauthorized'
  | 'rate_limited'
  | 'server'
  | 'network'
  | 'unsupported';

/** Every failure from this venue is a `UniswapApiError`; `kind` is stable for callers to branch on. */
export class UniswapApiError extends Error {
  override readonly name = 'UniswapApiError';
  constructor(
    readonly kind: UniswapErrorKind,
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
