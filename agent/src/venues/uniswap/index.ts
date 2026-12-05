// Uniswap Trading API venue (WP-11): quotes + swap calldata on Ethereum, Base and Robinhood Chain
// (Arbitrum wired in WP-38, quoted only once it is `tradeable`).
// API reference: https://api-docs.uniswap.org/api-reference/swapping/quote
import type { ChainKey, Quote, TxRequest, Venue } from '@phlux/config';
import { PROXY_PLACEHOLDER } from '../../env';
import { logger } from '../../logger';
import { CASH, CHAIN_IDS, SHARES_PER_TOKEN, TRADE_API } from './data';
import {
  type ApiQuoteResponse,
  type ApiSwapResponse,
  UniswapApiError,
  type UniswapErrorKind,
  type UniswapQuoteRequest,
  type UniswapToken,
} from './types';

export { UniswapApiError } from './types';

/** Placeholder swapper for price discovery; never signs. buildSwap re-quotes for the real swapper. */
export const QUOTE_SWAPPER = '0x000000000000000000000000000000000000dEaD';
/** Classic AMM routes only: excludes UniswapX (`DUTCH_V2`/`PRIORITY`), which needs a signed order. */
const CLASSIC_PROTOCOLS = ['V2', 'V3', 'V4'];
const ZERO = '0x0000000000000000000000000000000000000000';

export interface UniswapVenueOptions {
  fetch?: typeof fetch;
  /** Defaults to UNISWAP_API_KEY, else the proxy placeholder (the network proxy injects the key). */
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

const kindFor = (status: number, code?: string): UniswapErrorKind =>
  code === 'NoRouteFoundError'
    ? 'no_route'
    : status === 401 || status === 403
      ? 'unauthorized'
      : status === 429
        ? 'rate_limited'
        : status === 404
          ? 'no_route'
          : status >= 500
            ? 'server'
            : 'bad_request';

export const sharesPerToken = (t: UniswapToken): number =>
  t.sharesPerToken ?? SHARES_PER_TOKEN[t.address.toLowerCase()] ?? 1;

const units = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;

/** Hooked v4 pools make the API's `priceImpact` meaningless (spike WP-03). */
const isPlainClassic = (res: ApiQuoteResponse) =>
  res.routing === 'CLASSIC' &&
  (res.quote.route ?? []).every((path) =>
    path.every((p) => !p.hooks || p.hooks.toLowerCase() === ZERO),
  );

export function createUniswapVenue(opts: UniswapVenueOptions = {}): Venue {
  const doFetch = opts.fetch ?? fetch;
  const apiKey = opts.apiKey ?? process.env.UNISWAP_API_KEY ?? PROXY_PLACEHOLDER;
  const baseUrl = opts.baseUrl ?? TRADE_API;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  async function post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new UniswapApiError('network', `Uniswap ${path}: ${(err as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const code = typeof json.errorCode === 'string' ? json.errorCode : undefined;
      const detail = typeof json.detail === 'string' ? json.detail : res.statusText;
      throw new UniswapApiError(
        kindFor(res.status, code),
        `Uniswap ${path}: ${detail}`,
        res.status,
        code,
      );
    }
    return json as T;
  }

  async function fetchQuote(req: UniswapQuoteRequest): Promise<ApiQuoteResponse> {
    const chainId = CHAIN_IDS[req.token.chain];
    const cash = CASH[req.token.chain];
    if (!chainId || !cash) {
      throw new UniswapApiError(
        'unsupported',
        `Uniswap venue does not trade on ${req.token.chain}`,
      );
    }
    const [tokenIn, tokenOut] =
      req.side === 'buy' ? [cash.address, req.token.address] : [req.token.address, cash.address];
    const res = await post<ApiQuoteResponse>('/quote', {
      type: 'EXACT_INPUT',
      amount: req.amountIn,
      tokenInChainId: chainId,
      tokenOutChainId: chainId,
      tokenIn,
      tokenOut,
      swapper: req.swapper ?? QUOTE_SWAPPER,
      // Percent, and it must be a JSON number: the API rejects a string.
      slippageTolerance: req.slippageBps / 100,
      routingPreference: 'BEST_PRICE',
      protocols: CLASSIC_PROTOCOLS,
    });
    if (res.routing !== 'CLASSIC') {
      throw new UniswapApiError(
        'unsupported',
        `Uniswap returned ${res.routing} routing; only CLASSIC is supported`,
      );
    }
    if (!res.quote?.output?.amount)
      throw new UniswapApiError('no_route', 'Uniswap /quote: empty output');
    return res;
  }

  function toQuote(req: UniswapQuoteRequest, res: ApiQuoteResponse): Quote {
    const cash = CASH[req.token.chain]!;
    const amountOut = res.quote.output.amount;
    const spt = sharesPerToken(req.token);
    const [cashUnits, tokenUnits] =
      req.side === 'buy'
        ? [units(req.amountIn, cash.decimals), units(amountOut, req.token.decimals)]
        : [units(amountOut, cash.decimals), units(req.amountIn, req.token.decimals)];
    const q: Quote = {
      venue: 'uniswap',
      chain: req.token.chain,
      token: req.token,
      side: req.side,
      amountIn: req.amountIn,
      amountOut,
      // Cash is treated as $1. Price impact is in the output amount; slippage tolerance is not.
      avgPrice: cashUnits / (tokenUnits * spt),
      gasUsd: Number(res.quote.gasFeeUSD ?? 0),
      quotedAt: new Date().toISOString(),
      raw: res,
    };
    if (isPlainClassic(res) && typeof res.quote.priceImpact === 'number') {
      q.priceImpactBps = Math.round(Math.abs(res.quote.priceImpact) * 100);
    }
    return q;
  }

  return {
    kind: 'uniswap',
    supports: (chain: ChainKey) => chain in CHAIN_IDS,

    async quote(req) {
      const r = req as UniswapQuoteRequest;
      return toQuote(r, await fetchQuote(r));
    },

    async buildSwap(quote, recipient): Promise<TxRequest> {
      let res = quote.raw as ApiQuoteResponse | undefined;
      if (!res?.quote)
        throw new UniswapApiError('bad_request', 'Quote has no raw Uniswap response');
      // The swap pays out to the quote's swapper, so re-quote when it is not the recipient (the vault).
      if (res.quote.swapper.toLowerCase() !== recipient.toLowerCase()) {
        logger.debug({ chain: quote.chain, recipient }, 'uniswap: re-quoting for swapper');
        res = await fetchQuote({
          asset: quote.token.symbol,
          token: quote.token,
          side: quote.side,
          notionalUsd: 0,
          amountIn: quote.amountIn,
          slippageBps: Math.round(res.quote.slippage * 100),
          swapper: recipient,
        });
      }
      // No permit signature: the vault holds a Permit2 allowance (see README).
      const { swap } = await post<ApiSwapResponse>('/swap', { quote: res.quote });
      return {
        chain: quote.chain,
        to: swap.to,
        data: swap.data,
        value: BigInt(swap.value || 0).toString(),
      };
    },
  };
}

export const venue: Venue = createUniswapVenue();
