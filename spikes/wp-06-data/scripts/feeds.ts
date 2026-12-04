// Chainlink equity Data Feeds on Base + Ethereum: discover from the official
// reference-data-directory JSON (what docs.chain.link renders), then read onchain.
import { createPublicClient, http, parseAbi } from "viem";
import { base, mainnet } from "viem/chains";
import { getJson, nowSec, writeOut } from "./lib.ts";

const TICKERS = ["GOOGL", "AAPL", "NVDA", "TSLA"];
// Source: https://docs.chain.link/data-feeds/price-feeds/addresses (backed by this directory)
const NETWORKS = [
  { chain: base, rpc: "https://base-rpc.publicnode.com", dir: "https://reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json" },
  { chain: mainnet, rpc: "https://ethereum-rpc.publicnode.com", dir: "https://reference-data-directory.vercel.app/feeds-mainnet.json" },
];
const abi = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
]);

const results: any[] = [];
for (const net of NETWORKS) {
  const client = createPublicClient({ chain: net.chain, transport: http(net.rpc) });
  const dir: any[] = await getJson(net.dir);
  const feeds = dir.filter((f) => TICKERS.includes(f.docs?.baseAsset?.replace(/on$/, "")) && f.docs?.quoteAsset === "USD");
  for (const f of feeds) {
    const address = f.proxyAddress as `0x${string}`;
    const [round, decimals, description] = await Promise.all([
      client.readContract({ address, abi, functionName: "latestRoundData" }),
      client.readContract({ address, abi, functionName: "decimals" }),
      client.readContract({ address, abi, functionName: "description" }),
    ]);
    const updatedAt = Number(round[3]);
    results.push({
      chain: net.chain.name, chainId: net.chain.id, ticker: f.docs.baseAsset, name: f.name, path: f.path,
      proxyAddress: address, description, decimals,
      price: Number(round[1]) / 10 ** decimals,
      updatedAt, updatedAtIso: new Date(updatedAt * 1000).toISOString(), stalenessSec: nowSec() - updatedAt,
      heartbeatSec: f.heartbeat, deviationPct: f.threshold,
      marketHours: f.docs.marketHours ?? null, feedType: f.feedType, productTypeCode: f.docs.productTypeCode, feedCategory: f.feedCategory,
      docsUrl: `https://data.chain.link/feeds/${net.chain.id === 1 ? "ethereum/mainnet" : "base/base"}/${f.path}`,
    });
  }
}
// Explicitly record what's missing per chain/ticker.
const missing = NETWORKS.flatMap((n) => TICKERS.filter((t) => !results.some((r) => r.chainId === n.chain.id && r.ticker.replace(/on$/, "") === t)).map((t) => `${n.chain.name}:${t}`));
console.table(results.map(({ chain, name, price, stalenessSec, marketHours }) => ({ chain, name, price, stalenessSec, marketHours })));
writeOut("feeds", { fetchedAt: new Date().toISOString(), missing, feeds: results });
