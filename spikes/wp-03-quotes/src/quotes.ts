// Uniswap Trading API quote matrix: cash -> stock at $10/$100/$1,000, plus one stock -> cash sell (~$100).
// Read-only: only POST /v1/quote. The network proxy injects the real API key; we send a placeholder.
import { readFileSync, writeFileSync } from 'node:fs';

const API = 'https://trade-api.gateway.uniswap.org/v1/quote';
const SWAPPER = '0x000000000000000000000000000000000000dEaD'; // dummy swapper, never signs
const SIZES_USD = [10, 100, 1000];
const SELL_USD = 100;

type Token = { asset: string; issuer: string; chain: string; chainId: number; address: string; symbol: string; decimals: number; verified: boolean };
const tokens: Token[] = JSON.parse(readFileSync(new URL('../out/tokens.json', import.meta.url), 'utf8'));
const stocks = tokens.filter((t) => t.issuer !== 'stable' && t.verified);
// Cash token per chain: USDC where it exists; Robinhood Chain uses USDG (see README for why).
const CASH: Record<number, string> = { 1: 'USDC', 56: 'USDC', 8453: 'USDC', 4663: 'USDG' };
const cashOf = (chainId: number) => tokens.find((t) => t.chainId === chainId && t.symbol === CASH[chainId])!;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const units = (raw: string, d: number) => Number(raw) / 10 ** d;
const toRaw = (x: number, d: number) => BigInt(Math.floor(x * 1e6)) * 10n ** BigInt(d) / 1_000_000n;

async function quote(tokenIn: Token, tokenOut: Token, amountRaw: bigint) {
  const body = {
    type: 'EXACT_INPUT',
    amount: amountRaw.toString(),
    tokenInChainId: tokenIn.chainId,
    tokenOutChainId: tokenOut.chainId,
    tokenIn: tokenIn.address,
    tokenOut: tokenOut.address,
    swapper: SWAPPER,
    slippageTolerance: 0.5, // must be a JSON number
    routingPreference: 'BEST_PRICE', // lets the API pick UniswapX when it beats CLASSIC
  };
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'proxy-injected' },
      body: JSON.stringify(body),
    });
    const json: any = await res.json().catch(() => ({}));
    if (res.status === 429 && attempt < 5) { await sleep(2000 * (attempt + 1)); continue; }
    return { status: res.status, json };
  }
}

function summarize(json: any) {
  const q = json.quote ?? {};
  const route = (q.route ?? []).map((path: any[]) =>
    path.map((p) => `${p.tokenIn?.symbol}>${p.tokenOut?.symbol}(${p.type}${p.fee ? ' ' + p.fee : ''})`).join(' '));
  // UniswapX (DUTCH_*/PRIORITY) orders are gasless for the swapper: the filler pays gas and prices it in.
  const uniswapX = json.routing && json.routing !== 'CLASSIC';
  return {
    routing: json.routing,
    outputRaw: q.output?.amount ?? q.orderInfo?.outputs?.[0]?.startAmount,
    gasFeeUSD: q.gasFeeUSD != null ? Number(q.gasFeeUSD) : uniswapX ? 0 : null,
    classicGasUseEstimateUSD: q.classicGasUseEstimateUSD != null ? Number(q.classicGasUseEstimateUSD) : undefined,
    priceImpactPct: q.priceImpact ?? null,
    route: uniswapX ? ['UniswapX order (filler-routed; no route returned)'] : route,
  };
}

const results = [];
for (const t of stocks) {
  const cash = cashOf(t.chainId);
  let ref: number | null = null;
  for (const usd of SIZES_USD) {
    const { status, json } = await quote(cash, t, toRaw(usd, cash.decimals));
    const s = summarize(json);
    const row: any = { asset: t.asset, issuer: t.issuer, chain: t.chain, chainId: t.chainId, side: 'buy', sizeUSD: usd,
      tokenIn: cash.symbol, tokenOut: t.symbol, httpStatus: status, ...s };
    if (s.outputRaw) {
      const shares = units(s.outputRaw, t.decimals);
      row.outputTokens = shares;
      row.impliedPrice = usd / shares;
      row.effectivePrice = (usd + (s.gasFeeUSD ?? 0)) / shares;
      if (usd === SELL_USD) ref = row.impliedPrice;
    } else row.error = json;
    results.push(row);
    console.log(`${t.chain.padEnd(9)} ${t.symbol.padEnd(8)} buy  $${String(usd).padEnd(5)} ${s.routing ?? 'ERR ' + status} ${row.impliedPrice?.toFixed(2) ?? JSON.stringify(json).slice(0, 120)}`);
    await sleep(400);
  }
  if (ref) {
    const amountTokens = SELL_USD / ref;
    const { status, json } = await quote(t, cash, toRaw(amountTokens, t.decimals));
    const s = summarize(json);
    const row: any = { asset: t.asset, issuer: t.issuer, chain: t.chain, chainId: t.chainId, side: 'sell', sizeUSD: SELL_USD,
      inputTokens: amountTokens, tokenIn: t.symbol, tokenOut: cash.symbol, httpStatus: status, ...s };
    if (s.outputRaw) {
      const usdOut = units(s.outputRaw, cash.decimals);
      row.impliedPrice = usdOut / amountTokens;
      row.effectivePrice = (usdOut - (s.gasFeeUSD ?? 0)) / amountTokens;
    } else row.error = json;
    results.push(row);
    console.log(`${t.chain.padEnd(9)} ${t.symbol.padEnd(8)} sell $${SELL_USD}   ${s.routing ?? 'ERR ' + status} ${row.impliedPrice?.toFixed(2) ?? ''}`);
    await sleep(400);
  }
}

writeFileSync(new URL('../out/quotes.json', import.meta.url),
  JSON.stringify({ fetchedAt: new Date().toISOString(), api: API, swapper: SWAPPER, results }, null, 2) + '\n');
console.log(`wrote out/quotes.json (${results.length} quotes)`);
