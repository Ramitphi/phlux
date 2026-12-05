// WP-38 spike: live Uniswap Trading API quotes for $50 USDC -> stock token on Arbitrum One (42161),
// plus a sell-back of the received amount to measure round-trip cost.
// Run: NODE_USE_ENV_PROXY=1 node src/quotes.mjs   (x-api-key is injected by the network proxy)
import { writeFileSync } from 'node:fs';

const API = 'https://trade-api.gateway.uniswap.org/v1';
const CHAIN_ID = 42161;
// Circle native USDC on Arbitrum: https://developers.circle.com/stablecoins/usdc-contract-addresses
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const SWAPPER = '0x000000000000000000000000000000000000dEaD';
const NOTIONAL_USD = 50;

// Candidates from the LI.FI token list (GET https://li.quest/v1/tokens?chains=42161), 2026-12-05.
const CANDIDATES = [
  { asset: 'GOOGL', issuer: 'xstocks', symbol: 'GOOGLx', address: '0xe92f673Ca36C5E2Efd2DE7628f815f84807e803F', decimals: 18 },
  { asset: 'AAPL', issuer: 'xstocks', symbol: 'AAPLx', address: '0x9d275685dC284C8eB1C79f6ABA7a63Dc75ec890a', decimals: 18 },
  { asset: 'NVDA', issuer: 'xstocks', symbol: 'NVDAx', address: '0xc845b2894dBddd03858fd2D643B4eF725fE0849d', decimals: 18 },
  { asset: 'TSLA', issuer: 'xstocks', symbol: 'TSLAx', address: '0x8aD3c73F833d3F9A523aB01476625F269aEB7Cf0', decimals: 18 },
  { asset: 'TSLA', issuer: 'ondo', symbol: 'TSLAon', address: '0xB298bc2fAc7AEDA17FE0812323A98E6278a91557', decimals: 18 },
  { asset: 'TSLA', issuer: 'backed-legacy', symbol: 'bTSLA', address: '0x14A5f2872396802C3Cc8942A39Ab3E4118EE5038', decimals: 18 },
  { asset: 'NVDA', issuer: 'backed-legacy', symbol: 'bNVDA', address: '0xA34C5e0AbE843E10461E2C9586Ea03E55Dbcc495', decimals: 18 },
  { asset: 'AAPL', issuer: 'reality', symbol: 'rAAPL', address: '0xaBa5e0C80e9f58E391214689fB342049C0d31892', decimals: 18 },
];

async function quote(tokenIn, tokenOut, amount) {
  const res = await fetch(`${API}/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'proxy-injected' },
    body: JSON.stringify({
      type: 'EXACT_INPUT',
      amount,
      tokenInChainId: CHAIN_ID,
      tokenOutChainId: CHAIN_ID,
      tokenIn,
      tokenOut,
      swapper: SWAPPER,
      slippageTolerance: 0.5,
      routingPreference: 'BEST_PRICE',
      protocols: ['V2', 'V3', 'V4'],
    }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const results = [];
for (const c of CANDIDATES) {
  const buy = await quote(USDC, c.address, String(NOTIONAL_USD * 1e6));
  const r = { ...c, chainId: CHAIN_ID, notionalUsd: NOTIONAL_USD, httpStatus: buy.status };
  const q = buy.json.quote;
  if (buy.status === 200 && q?.output?.amount) {
    const out = Number(q.output.amount) / 10 ** c.decimals;
    r.ok = true;
    r.amountOut = q.output.amount;
    r.avgPriceUsd = NOTIONAL_USD / out;
    r.gasUsd = Number(q.gasFeeUSD ?? NaN);
    r.priceImpactPct = q.priceImpact ?? null;
    r.route = (q.route ?? []).map((hop) =>
      hop.map((p) => `${p.type}${p.fee ? `:${p.fee}` : ''}`).join('>'),
    );
    const sell = await quote(c.address, USDC, q.output.amount);
    if (sell.status === 200 && sell.json.quote?.output?.amount) {
      const back = Number(sell.json.quote.output.amount) / 1e6;
      r.roundTripUsd = back;
      r.roundTripCostBps = Math.round((1 - back / NOTIONAL_USD) * 10_000);
    } else r.sellError = sell.json.errorCode ?? sell.json.detail ?? sell.status;
  } else {
    r.ok = false;
    r.error = buy.json.errorCode ?? buy.json.detail ?? JSON.stringify(buy.json).slice(0, 200);
  }
  results.push(r);
  console.log(
    c.symbol,
    r.ok
      ? `px=${r.avgPriceUsd.toFixed(2)} gas=$${r.gasUsd} impact=${r.priceImpactPct}% roundTrip=${r.roundTripCostBps}bps ${r.route}`
      : `FAIL ${r.httpStatus} ${r.error}`,
  );
}

// Only issuers Phlux already models (xstocks, ondo) with an official address source count as tradeable.
const MODELLED = new Set(['xstocks', 'ondo']);
const tradeable = results.filter((r) => r.ok && MODELLED.has(r.issuer)).map((r) => r.symbol);
const summary = {
  quotedAt: new Date().toISOString(),
  chainId: CHAIN_ID,
  usdc: USDC,
  candidatesSource: 'https://li.quest/v1/tokens?chains=42161',
  verdict: {
    tradeableStocks: tradeable,
    chainTradeable: tradeable.length > 0,
    note:
      tradeable.length > 0
        ? 'At least one modelled issuer token routes on Uniswap.'
        : 'No xStocks/Ondo/Backed stock token routes on Uniswap on 42161: Arbitrum is a cash/vault chain only (tradeable: false).',
  },
  results,
};
writeFileSync(new URL('../out/arbitrum.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
