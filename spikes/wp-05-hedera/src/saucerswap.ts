// Task 4: SaucerSwap fallback. HBAR -> USDC on Hedera mainnet: REST pool data + a gas-free QuoterV2 eth_call.
import { createPublicClient, decodeFunctionResult, encodeFunctionData, encodePacked, http, parseAbi } from 'viem';
import { MIRROR, getJson, postJson, writeOut } from './lib.ts';

// Contract + token IDs from https://docs.saucerswap.finance/developers/contracts (Hedera mainnet)
const IDS = {
  v2SwapRouter: '0.0.3949434',
  v2QuoterV2: '0.0.3949424',
  v1RouterV3: '0.0.3045981',
  whbarToken: '0.0.1456986', // use WHBAR in V2 paths, per docs.saucerswap.finance/developers/v2/swap/swap-quote
  usdcToken: '0.0.456858',
};
const SAUCER_API = 'https://api.saucerswap.finance'; // https://docs.saucerswap.finance/developers/overview
const HASHIO = 'https://mainnet.hashio.io/api'; // https://docs.hedera.com/hedera/core-concepts/smart-contracts/json-rpc-relay

const longZero = (id: string) => `0x${BigInt(id.split('.')[2]).toString(16).padStart(40, '0')}` as `0x${string}`;
const contractEvm = async (id: string) => (await getJson(`${MIRROR}/contracts/${id}`)).evm_address as `0x${string}`;

const pools: any[] = await getJson(`${SAUCER_API}/V2/pools`);
const pair = pools
  .filter((p) => new Set([p.tokenA.id, p.tokenB.id]).has(IDS.usdcToken) && new Set([p.tokenA.id, p.tokenB.id]).has(IDS.whbarToken))
  .map((p) => ({ poolId: p.id, contractId: p.contractId, fee: p.fee, liquidity: p.liquidity,
    tokenA: `${p.tokenA.symbol} ${p.tokenA.id}`, tokenB: `${p.tokenB.symbol} ${p.tokenB.id}`,
    amountA: p.amountA, amountB: p.amountB, hbarPriceUsd: p.tokenB.symbol === 'HBAR' ? p.tokenB.priceUsd : p.tokenA.priceUsd }));
if (!pair.length) throw new Error('no WHBAR/USDC V2 pool found');
const best = pair.sort((a, b) => Number(BigInt(b.liquidity) - BigInt(a.liquidity)))[0];

const client = createPublicClient({ transport: http(HASHIO) });
const quoterAbi = parseAbi([
  'function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)',
]);
const quoter = await contractEvm(IDS.v2QuoterV2);
const router = await contractEvm(IDS.v2SwapRouter);
const path = encodePacked(['address', 'uint24', 'address'], [longZero(IDS.whbarToken), best.fee, longZero(IDS.usdcToken)]);

// Two gas-free routes: Hashio JSON-RPC eth_call, and the mirror node's /contracts/call (EVM simulation).
async function viaHashio(amountIn: bigint) {
  const { result } = await client.simulateContract({ address: quoter, abi: quoterAbi, functionName: 'quoteExactInput', args: [path, amountIn] });
  return result[0];
}
async function viaMirror(amountIn: bigint) {
  const data = encodeFunctionData({ abi: quoterAbi, functionName: 'quoteExactInput', args: [path, amountIn] });
  const r = await postJson(`${MIRROR}/contracts/call`, { to: quoter, data, estimate: false, block: 'latest' });
  return decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInput', data: r.result })[0];
}

// V1 constant-product router: view getAmountsOut, a plain eth_call (docs.saucerswap.finance/developers/v1/swap/swap-quote)
const v1Abi = parseAbi(['function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)']);
const v1Router = await contractEvm(IDS.v1RouterV3);
async function v1ViaHashio(amountIn: bigint) {
  const amounts = await client.readContract({ address: v1Router, abi: v1Abi, functionName: 'getAmountsOut', args: [amountIn, [longZero(IDS.whbarToken), longZero(IDS.usdcToken)]] });
  return amounts[1];
}

const quotes: Record<string, unknown>[] = [];
for (const hbar of [10, 100, 1000]) {
  const amountIn = BigInt(hbar) * 10n ** 8n; // HBAR/WHBAR = 8 decimals (tinybar)
  const row: Record<string, unknown> = { hbarIn: hbar };
  for (const [name, fn] of [['v2QuoterViaHashio', viaHashio], ['v2QuoterViaMirror', viaMirror], ['v1RouterViaHashio', v1ViaHashio]] as const) {
    try {
      const usdc = Number(await fn(amountIn)) / 1e6;
      row[name] = { usdcOut: usdc, impliedHbarUsd: +(usdc / hbar).toFixed(6) };
    } catch (e) {
      row[name] = { error: String((e as any)?.details ?? e).split('\n')[0].slice(0, 200) };
    }
  }
  quotes.push(row);
}

const report = {
  fetchedAt: new Date().toISOString(),
  contracts: { ...IDS, v2SwapRouterEvm: router, v2QuoterV2Evm: quoter, v1RouterV3Evm: v1Router },
  pool: best,
  path: { encoded: path, note: `WHBAR -> fee ${best.fee} (${best.fee / 1e4}%) -> USDC` },
  quotes,
  executeNote: 'Swap = SwapRouter.multicall([exactInput({path, recipient, deadline, amountIn, amountOutMinimum}), refundETH()]) with value=HBAR; recipient must be associated with USDC. See docs.saucerswap.finance/developers/v2/swap/swap-hbar-for-tokens',
};
console.log(JSON.stringify(report, null, 2));
writeOut('saucerswap.json', report);
