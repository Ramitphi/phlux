// SODAX quote over the public HTTP API (no key, no signing), mapped to the shared `Quote` shape.
import type { Quote, QuoteRequest } from '@phlux/config';
import {
  HBAR,
  HBAR_INPUT_BELOW_USD,
  MIN_ORDER_USD,
  SODAX_API,
  SODAX_CHAIN_KEY,
  SODAX_ERR_TOO_LOW,
  SODAX_HEDERA_CHAIN_ID,
  USDC,
  USDC_FIXED_COST_USD,
  tokenIdToEvm,
  type CashToken,
} from './data';

export class BelowMinimumError extends Error {}

/** What `executeIntent` needs to rebuild the intent. Stored in `Quote.raw`. */
export interface SodaxQuoteRaw {
  inputToken: `0x${string}`;
  outputToken: `0x${string}`;
  /** Hedera token id the recipient must be associated with. */
  outputTokenId: string;
  inputSymbol: string;
  inputAmount: string;
  quotedAmount: string;
}

async function http<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SODAX_API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let code: number | undefined;
    try {
      code = (JSON.parse(text) as { code?: number }).code;
    } catch {
      /* not JSON */
    }
    if (code === SODAX_ERR_TOO_LOW)
      throw new BelowMinimumError(`SODAX: input amount too low (${text})`);
    throw new Error(`SODAX ${path} -> ${res.status} ${text.slice(0, 200)}`);
  }
  return JSON.parse(text) as T;
}

async function hbarUsd(): Promise<number> {
  const rows =
    await http<{ chainId: string; address: string; priceUsd: number }[]>('/v1/intent/oracle');
  const row = rows.find(
    (r) => r.chainId === SODAX_HEDERA_CHAIN_ID && r.address.toLowerCase() === HBAR.address,
  );
  if (!row?.priceUsd) throw new Error('SODAX oracle: no HBAR price');
  return row.priceUsd;
}

const toUnits = (x: number, decimals: number) => BigInt(Math.floor(x * 10 ** decimals)).toString();

/** Buy: cash → stock (input chosen by size unless forced). Sell: stock → USDC. */
export async function quoteSodax(
  req: QuoteRequest,
  opts: { input?: 'USDC' | 'HBAR' } = {},
): Promise<Quote> {
  if (req.token.chain !== 'hedera')
    throw new Error(`SODAX venue: unsupported chain ${req.token.chain}`);
  if (req.notionalUsd < MIN_ORDER_USD) {
    throw new BelowMinimumError(
      `SODAX minimum order is $${MIN_ORDER_USD}; got $${req.notionalUsd}`,
    );
  }
  const stock = tokenIdToEvm(req.token.address);
  const buying = req.side === 'buy';
  let cash: CashToken = USDC;
  let amountIn: string;
  if (buying) {
    const input = opts.input ?? (req.notionalUsd < HBAR_INPUT_BELOW_USD ? 'HBAR' : 'USDC');
    cash = input === 'HBAR' ? HBAR : USDC;
    amountIn = toUnits(
      input === 'HBAR' ? req.notionalUsd / (await hbarUsd()) : req.notionalUsd,
      cash.decimals,
    );
  } else {
    amountIn = req.amountIn;
  }
  const [src, dst] = buying ? [cash.address, stock] : [stock, USDC.address];
  const res = await http<{ quotedAmount: string }>('/v1/swaps/quote', {
    tokenSrc: src,
    tokenSrcChainKey: SODAX_CHAIN_KEY,
    tokenDst: dst,
    tokenDstChainKey: SODAX_CHAIN_KEY,
    amount: amountIn,
    quoteType: 'exact_input',
  });

  const shares = Number(buying ? res.quotedAmount : amountIn) / 10 ** req.token.decimals;
  if (!(shares > 0)) throw new Error('SODAX quote: zero output');
  // The fixed cost is already inside quotedAmount; move it to gasUsd so ranking's
  // q × (1 + gas/S) counts it once and avgPrice is the marginal (bps) price.
  const gasUsd = buying && cash === USDC ? USDC_FIXED_COST_USD : 0;
  const avgPrice = buying
    ? (req.notionalUsd - gasUsd) / shares
    : Number(res.quotedAmount) / 10 ** USDC.decimals / shares;

  const raw: SodaxQuoteRaw = {
    inputToken: src,
    outputToken: dst,
    outputTokenId: buying ? req.token.address : USDC.tokenId!,
    inputSymbol: buying ? cash.symbol : req.token.symbol,
    inputAmount: amountIn,
    quotedAmount: res.quotedAmount,
  };
  return {
    venue: 'sodax',
    chain: 'hedera',
    token: req.token,
    side: req.side,
    amountIn,
    amountOut: res.quotedAmount,
    avgPrice,
    gasUsd,
    quotedAt: new Date().toISOString(),
    raw,
  };
}
