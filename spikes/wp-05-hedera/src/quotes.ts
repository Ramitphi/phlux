// Task 2: SODAX quotes (no signing) for Hedera USDC <-> GOOGL, compared to the solver oracle mark price.
import { SODAX_ORACLE, SODAX_SWAPS, bySymbol, getJson, postJson, sodaxTokens, writeOut, type SodaxToken } from './lib.ts';

const STOCK = process.env.STOCK ?? 'GOOGL';
const HEDERA_CHAIN_ID = '18501'; // SODAX relay chain id for Hedera, as used in /v1/intent/oracle rows

const hedera = await sodaxTokens('hedera');
const robinhood = await sodaxTokens('robinhood');
const usdc = bySymbol(hedera, 'USDC');
const hbar = bySymbol(hedera, 'HBAR');
const stockH = bySymbol(hedera, STOCK);
const stockRh = bySymbol(robinhood, STOCK);

const oracle: any[] = await getJson(SODAX_ORACLE);
const mark = (t: SodaxToken, chainId: string) =>
  oracle.find((o) => o.chainId === chainId && o.address.toLowerCase() === t.address.toLowerCase())?.priceUsd as number | undefined;
const refPx = mark(stockH, HEDERA_CHAIN_ID)!;
const hbarPx = mark(hbar, HEDERA_CHAIN_ID)!;

const units = (x: number, d: number) => BigInt(Math.round(x * 10 ** Math.min(d, 8))) * 10n ** BigInt(Math.max(d - 8, 0));
const human = (x: string, d: number) => Number(x) / 10 ** d;

async function quote(label: string, src: SodaxToken, dst: SodaxToken, amountIn: number, usdIn: number) {
  const body = {
    tokenSrc: src.address, tokenSrcChainKey: src.chainKey,
    tokenDst: dst.address, tokenDstChainKey: dst.chainKey,
    amount: units(amountIn, src.decimals).toString(), quoteType: 'exact_input',
  };
  const t0 = performance.now();
  try {
    const r = await postJson(`${SODAX_SWAPS}/quote`, body);
    const out = human(r.quotedAmount, dst.decimals);
    const buying = !!dst.isRwa;
    const px = buying ? usdIn / out : out / amountIn; // implied USD per share
    const costPct = ((buying ? px / refPx : refPx / px) - 1) * 100; // cost vs oracle mark, + = worse for us
    const costUsd = buying ? usdIn - out * refPx : usdIn - out; // USD lost vs oracle mark
    return { label, request: body, amountIn, usdIn, quotedOut: out, impliedPxUsd: +px.toFixed(4),
      costVsOraclePct: +costPct.toFixed(3), costUsd: +costUsd.toFixed(4), latencyMs: Math.round(performance.now() - t0) };
  } catch (e) {
    return { label, request: body, amountIn, usdIn, error: String(e).slice(0, 300) };
  }
}

const results: any[] = [];
for (const usd of [1, 2, 5, 10, 100, 1000]) results.push(await quote(`Hedera USDC -> Hedera ${STOCK} $${usd}`, usdc, stockH, usd, usd));
for (const usd of [10, 100]) results.push(await quote(`Hedera ${STOCK} -> Hedera USDC $${usd}`, stockH, usdc, usd / refPx, usd));
for (const usd of [1, 10, 100]) results.push(await quote(`Hedera HBAR -> Hedera ${STOCK} $${usd}`, hbar, stockH, usd / hbarPx, usd));
results.push(await quote(`Hedera USDC -> Robinhood Chain ${STOCK} $10 (cross-chain)`, usdc, stockRh, 10, 10));
results.push(await quote(`Hedera USDC -> Robinhood Chain ${STOCK} $100 (cross-chain)`, usdc, stockRh, 100, 100));

const [solverFee, deadline] = await Promise.all([
  getJson(`${SODAX_SWAPS}/fees/solver?amount=${units(100, usdc.decimals)}`).catch((e) => String(e)),
  getJson(`${SODAX_SWAPS}/deadline`).catch((e) => String(e)),
]);

const report = {
  fetchedAt: new Date().toISOString(),
  stock: STOCK,
  reference: {
    source: 'SODAX solver oracle GET /v1/intent/oracle (the solver mark; per SODAX docs = Robinhood Chain Chainlink feed, else Robinhood price API)',
    priceUsd: refPx, hbarUsd: hbarPx,
  },
  solverFeeFor100Usdc: solverFee,
  suggestedDeadline: deadline,
  quotes: results,
};
console.table(results.map((r) => ({ label: r.label, out: r.quotedOut, px: r.impliedPxUsd, costPct: r.costVsOraclePct, costUsd: r.costUsd, ms: r.latencyMs, err: r.error?.slice(0, 60) })));
console.log('reference', report.reference, 'solverFee', solverFee, 'deadline', deadline);
writeOut(`quotes-${STOCK.toLowerCase()}.json`, report);
