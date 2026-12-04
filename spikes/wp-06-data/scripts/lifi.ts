// LI.FI cash-rail costs for USDC rebalancing. Quote-only (no tx is signed or sent).
// API: https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer
import { getJson, writeOut } from "./lib.ts";

const API = "https://li.quest/v1";
const DUMMY_FROM = "0x000000000000000000000000000000000000dEaD"; // quote only, never signs
const AMOUNTS_USD = [50, 500];
// Token symbols are resolved by LI.FI itself; Robinhood Chain (4663) has no USDC listed
// on LI.FI, so we quote into USDG (its main stablecoin there).
const ROUTES = [
  { from: 1, to: 56, fromToken: "USDC", toToken: "USDC" },
  { from: 56, to: 8453, fromToken: "USDC", toToken: "USDC" },
  { from: 8453, to: 4663, fromToken: "USDC", toToken: "USDC" },
  { from: 8453, to: 4663, fromToken: "USDC", toToken: "USDG" },
  { from: 8453, to: 1, fromToken: "USDC", toToken: "USDC" },
];

const chains: any[] = (await getJson(`${API}/chains?chainTypes=EVM,SVM,UTXO,MVM,TVM`)).chains;
const name = (id: number) => chains.find((c) => c.id === id)?.name ?? String(id);
const supported = { robinhood4663: chains.some((c) => c.id === 4663), hedera295: chains.some((c) => c.id === 295) };

const quotes: any[] = [];
for (const r of ROUTES) {
  const tok = await getJson(`${API}/token?chain=${r.from}&token=${r.fromToken}`);
  for (const usd of AMOUNTS_USD) {
    const base = { route: `${name(r.from)} ${r.fromToken} → ${name(r.to)} ${r.toToken}`, fromChain: r.from, toChain: r.to, amountUsd: usd };
    const qs = new URLSearchParams({
      fromChain: String(r.from), toChain: String(r.to), fromToken: tok.address, toToken: r.toToken,
      fromAmount: String(BigInt(usd) * 10n ** BigInt(tok.decimals)), fromAddress: DUMMY_FROM, slippage: "0.005",
    });
    try {
      const q = await getJson(`${API}/quote?${qs}`);
      const sum = (xs: any[] = []) => xs.reduce((a, x) => a + Number(x.amountUSD ?? 0), 0);
      const fees = q.estimate.feeCosts ?? [];
      quotes.push({
        ...base, ok: true, tool: q.tool, toolName: q.toolDetails?.name,
        steps: (q.includedSteps ?? []).map((s: any) => `${s.type}:${s.tool}`),
        feeUsd: sum(fees), feeUsdPaidSeparately: sum(fees.filter((f: any) => !f.included)),
        gasUsd: sum(q.estimate.gasCosts), durationSec: q.estimate.executionDuration,
        toAmount: Number(q.estimate.toAmount) / 10 ** q.action.toToken.decimals,
        toAmountMin: Number(q.estimate.toAmountMin) / 10 ** q.action.toToken.decimals,
        toAmountUsd: Number(q.estimate.toAmountUSD), toToken: `${q.action.toToken.symbol} ${q.action.toToken.address}`,
        feeBreakdown: fees.map((f: any) => ({ name: f.name, usd: Number(f.amountUSD), included: f.included })),
      });
    } catch (e) {
      quotes.push({ ...base, ok: false, error: String((e as Error).message).slice(0, 300) });
    }
  }
}
console.table(quotes.map((q) => ({ route: q.route, usd: q.amountUsd, tool: q.tool ?? "—", fee: q.feeUsd?.toFixed(3), gas: q.gasUsd?.toFixed(3), sec: q.durationSec, min: q.toAmountMin, err: q.ok ? "" : q.error.slice(0, 50) })));
writeOut("lifi", { fetchedAt: new Date().toISOString(), supported, chainCount: chains.length, chainIds: chains.map((c) => c.id), quotes });
