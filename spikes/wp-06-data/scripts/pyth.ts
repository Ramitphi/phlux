// Pyth (backup oracle): discover equity price IDs via Hermes, then fetch latest prices.
// Source: https://docs.pyth.network/price-feeds/core/api-reference (Hermes v2)
import { getJson, nowSec, writeOut } from "./lib.ts";

const HERMES = "https://hermes.pyth.network";
const TICKERS = ["GOOGL", "AAPL", "NVDA", "TSLA"];

const feeds: any[] = [];
for (const t of TICKERS) {
  const list: any[] = await getJson(`${HERMES}/v2/price_feeds?query=${t}&asset_type=equity`);
  // Keep exact-ticker matches: Equity.US.<T>/USD (regular session) and any session/24-7 variants.
  for (const f of list) if (new RegExp(`\\.${t}/USD`).test(f.attributes.symbol)) feeds.push({ ticker: t, id: f.id, ...f.attributes });
}

// Since the Pyth Core upgrade (2026-08-26) Hermes price endpoints need an API key
// (Authorization: Bearer). Source: https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes
const key = process.env.PYTH_API_KEY;
const qs = feeds.map((f) => `ids[]=${f.id}`).join("&");
let latest: any;
try {
  latest = await getJson(`${HERMES}/v2/updates/price/latest?${qs}&parsed=true`, key ? { headers: { Authorization: `Bearer ${key}` } } : undefined);
} catch (e) {
  const error = String((e as Error).message).slice(0, 120);
  console.error(`price fetch failed (${key ? "with" : "without"} PYTH_API_KEY): ${error}`);
  console.table(feeds.map(({ symbol, id }) => ({ symbol, id })));
  writeOut("pyth", { fetchedAt: new Date().toISOString(), hermes: HERMES, priceFetch: { ok: false, error, note: "Hermes requires an API key since 2026-08-26; set PYTH_API_KEY" }, feeds: feeds.map(({ ticker, symbol, description, id, schedule }) => ({ ticker, symbol, description, id: `0x${id}`, schedule })) });
  process.exit(0);
}
const byId = new Map<string, any>(latest.parsed.map((p: any) => [p.id, p]));

const rows = feeds.map((f) => {
  const p = byId.get(f.id);
  const scale = 10 ** p.price.expo;
  return {
    ticker: f.ticker, symbol: f.symbol, description: f.description, id: `0x${f.id}`,
    price: Number(p.price.price) * scale, conf: Number(p.price.conf) * scale,
    confPct: (100 * Number(p.price.conf)) / Number(p.price.price),
    publishTime: p.price.publish_time, publishTimeIso: new Date(p.price.publish_time * 1000).toISOString(),
    stalenessSec: nowSec() - p.price.publish_time,
    emaPrice: Number(p.ema_price.price) * scale,
    // Market-session info Pyth exposes: the `schedule` attribute (NY-time trading windows + holidays)
    // and per-update metadata (prev_publish_time, slot). There is no explicit "market open" flag.
    schedule: f.schedule, metadata: p.metadata,
  };
});
console.table(rows.map(({ symbol, price, confPct, stalenessSec }) => ({ symbol, price, confPct: confPct.toFixed(4), stalenessSec })));
writeOut("pyth", { fetchedAt: new Date().toISOString(), hermes: HERMES, priceFetch: { ok: true }, feeds: rows });
