// WP-26 step 1: probe GET /supported on each facilitator and write out/facilitators.json.
import { writeFileSync, mkdirSync } from "node:fs";

const FACILITATORS = [
  { name: "blocky402-mainnet", url: "https://api.blocky402.com", docs: "https://blocky402.com" },
  { name: "blocky402-testnet", url: "https://api.testnet.blocky402.com", docs: "https://blocky402.com" },
  { name: "x402.org public testnet facilitator", url: "https://x402.org/facilitator", docs: "https://x402.org" },
  { name: "coinbase-cdp", url: "https://api.cdp.coinbase.com/platform/v2/x402", docs: "https://docs.cdp.coinbase.com/x402" },
];

const results = [];
for (const f of FACILITATORS) {
  const res = await fetch(`${f.url}/supported`).catch((e: Error) => e);
  if (res instanceof Error) {
    results.push({ ...f, reachable: false, error: res.message });
    continue;
  }
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* keep raw text */ }
  const kinds = (body as { kinds?: { scheme: string; network: string; x402Version: number }[] }).kinds ?? [];
  results.push({
    ...f,
    status: res.status,
    apiKeyRequired: res.status === 401 || res.status === 403,
    summary: kinds.map(k => `v${k.x402Version} ${k.scheme} @ ${k.network}`),
    supported: body,
  });
  console.log(`${f.name}: HTTP ${res.status} ${kinds.length} kinds`);
}

mkdirSync("out", { recursive: true });
writeFileSync("out/facilitators.json", JSON.stringify({ probedAt: new Date().toISOString(), results }, null, 2) + "\n");
