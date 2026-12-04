// Turn out/quotes.json into markdown tables (printed to stdout and written to out/tables.md).
import { readFileSync, writeFileSync } from 'node:fs';

const { fetchedAt, results } = JSON.parse(readFileSync(new URL('../out/quotes.json', import.meta.url), 'utf8'));
const f = (x: number | null | undefined, d = 2) => (x == null || Number.isNaN(x) ? '—' : x.toFixed(d));
const lines: string[] = [`_Quotes fetched ${fetchedAt}_`, ''];

lines.push('| Asset | Chain | Token | Side | Size | Routing | Implied price | Gas USD | Effective price | Price impact % | Route |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  const tok = r.side === 'buy' ? r.tokenOut : r.tokenIn;
  const route = r.route?.length ? r.route.join(' / ') : r.error ? `ERROR: ${JSON.stringify(r.error).slice(0, 80)}` : '';
  lines.push(`| ${r.asset} | ${r.chain} | ${tok} | ${r.side} | $${r.sizeUSD} | ${r.routing ?? 'n/a'} | ${f(r.impliedPrice)} | ${f(r.gasFeeUSD, 3)} | ${f(r.effectivePrice)} | ${r.priceImpactPct ?? '—'} | ${route} |`);
}

// Spread per asset: best vs worst effective buy price, across all chains and excluding BNB (thin pools).
const assets = [...new Set(results.map((r: any) => r.asset))];
const views: [string, (r: any) => boolean][] = [['all chains', () => true], ['excluding bnb', (r) => r.chain !== 'bnb']];
for (const [title, keep] of views) {
  lines.push('', `**Spread, ${title}**`, '', '| Asset | Size | Cheapest (effective) | Most expensive (effective) | Spread % |', '|---|---|---|---|---|');
  for (const a of assets) for (const size of [10, 100, 1000]) {
    const rows = results.filter((r: any) => r.asset === a && r.side === 'buy' && r.sizeUSD === size && r.effectivePrice && keep(r));
    if (rows.length < 2) continue;
    rows.sort((x: any, y: any) => x.effectivePrice - y.effectivePrice);
    const lo = rows[0], hi = rows[rows.length - 1];
    lines.push(`| ${a} | $${size} | ${lo.chain} ${lo.tokenOut} ${f(lo.effectivePrice)} | ${hi.chain} ${hi.tokenOut} ${f(hi.effectivePrice)} | ${f((hi.effectivePrice / lo.effectivePrice - 1) * 100)} |`);
  }
}

const md = lines.join('\n') + '\n';
writeFileSync(new URL('../out/tables.md', import.meta.url), md);
console.log(md);
