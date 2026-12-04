// Discover the Ondo <-> Robinhood StablePair pools on Robinhood Chain (4663).
// Ondo announced 11 stocks paired with Robinhood stock tokens in Uniswap v4 StablePair pools (Oct 27, 2026):
// https://cryptobriefing.com/ondo-brings-15-tokenized-stocks-to-robinhood-chain-with-uniswap-liquidity-pools/
// We found the GOOGL/GOOGLon pool via a currency-filtered Initialize query, read its hook, then list every
// pool initialized with that hook around the launch block. Robinhood Chain has no public Ondo token registry
// that we could reach, so this pool set is the cross-check for the 4663 addresses in registry.ts.
// Read-only: eth_getLogs + eth_call. The public RPC caps a query at 10M blocks / 10k logs and rate-limits.
import { createPublicClient, http, parseAbiItem, erc20Abi } from 'viem';
import { CHAINS } from './registry.js';

// Source: https://docs.uniswap.org/contracts/v4/deployments (Robinhood Chain: 4663)
const POOL_MANAGER = '0x8366a39CC670B4001A1121B8F6A443A643e40951';
// Hook of pool 0x8e3d223e…666b (GOOGL/GOOGLon, initialized at block 98427929).
const STABLE_PAIR_HOOK = '0xd061f665d1c4816787FCeAa168FA66c59d3Abcc0';
const LAUNCH_BLOCK = 98_427_929n;
const WINDOW = 2_000_000n;
const STEP = 250_000n;

const initialize = parseAbiItem(
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)');
const pc = createPublicClient({ transport: http(CHAINS[4663].rpc, { retryCount: 8, retryDelay: 1500 }) });
const symbol = (address: `0x${string}`) => pc.readContract({ address, abi: erc20Abi, functionName: 'symbol' }).catch(() => '?');

for (let from = LAUNCH_BLOCK - WINDOW; from < LAUNCH_BLOCK + WINDOW; from += STEP) {
  const logs = await pc.getLogs({ address: POOL_MANAGER, event: initialize, fromBlock: from, toBlock: from + STEP - 1n });
  for (const l of logs) {
    if (l.args.hooks!.toLowerCase() !== STABLE_PAIR_HOOK.toLowerCase()) continue;
    const [c0, c1] = [l.args.currency0!, l.args.currency1!];
    console.log(`${l.blockNumber} ${(await symbol(c0)).padEnd(7)} ${c0}  ${(await symbol(c1)).padEnd(7)} ${c1}  poolId=${l.args.id}`);
  }
}
