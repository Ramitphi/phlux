// Onchain activity of one PhluxVault across VAULT_CHAINS: vault events plus cash-token transfers.
// Event signatures: contracts/src/PhluxVault.sol. Read-only (eth_getCode / eth_getLogs / eth_getBlock).
import {
  createPublicClient,
  fallback,
  formatUnits,
  http,
  parseAbi,
  type Address,
  type PublicClient,
} from 'viem';
import { ASSETS, VAULT_CHAINS, getChain, rpcUrlsFor, type VaultChainKey } from '@phlux/config';

export const vaultEventsAbi = parseAbi([
  'event Executed(address indexed target, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)',
  'event OwnerExecuted(address indexed target, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)',
  'event Bridged(address indexed target, uint256 amount)',
  'event Withdrawn(address indexed token, address indexed to, uint256 amount)',
  'event PolicySet(uint256 maxTradeUsdc, uint256 dailyCapUsdc, uint256 dailyBridgeCapUsdc)',
  'event AgentSet(address indexed agent)',
  'event Paused()',
  'event Unpaused()',
]);
const transferEvent = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
])[0];
const ownerAbi = parseAbi(['function owner() view returns (address)']);

export type VaultEventKind =
  | 'deposit'
  | 'trade'
  | 'owner_trade'
  | 'bridge'
  | 'withdraw'
  | 'policy'
  | 'agent'
  | 'pause'
  | 'unpause';

export interface VaultEvent {
  chain: VaultChainKey;
  kind: VaultEventKind;
  /** ISO time of the block. */
  ts: string;
  txHash: string;
  explorerUrl: string;
  amounts: { token: string; amount: string; symbol: string }[];
  summary: string;
  /** Sort key within a chain (block, log index); not part of the public shape. */
  block: bigint;
  logIndex: number;
}

export interface ChainResult {
  chain: VaultChainKey;
  status: 'ok' | 'no_vault' | 'error';
  fromBlock?: string;
  toBlock?: string;
  error?: string;
}

/** The viem calls this module uses; tests pass a mock. */
export type Reader = Pick<
  PublicClient,
  'getCode' | 'getBlockNumber' | 'getLogs' | 'getBlock' | 'readContract'
>;

export interface ReadOptions {
  env?: Record<string, string | undefined>;
  client?: (chain: VaultChainKey) => Reader;
  /** Blocks per eth_getLogs call. Default VAULT_EVENTS_CHUNK or 10k (common public-RPC cap). */
  chunk?: bigint;
  /** Lookback when VAULT_EVENTS_FROM_BLOCK_<CHAIN> is unset. Default 200k blocks. */
  lookback?: bigint;
}

const defaultClient = (env: Record<string, string | undefined>) => (chain: VaultChainKey) =>
  createPublicClient({ transport: fallback(rpcUrlsFor(chain, env).map((u) => http(u))) }) as Reader;

/** Symbol/decimals of a known token on a chain (cash token + issuer tokens from @phlux/config). */
function tokenInfo(chain: VaultChainKey, address: string): { symbol: string; decimals: number } {
  const a = address.toLowerCase();
  const cash = getChain(chain).cash;
  if (cash && cash.address.toLowerCase() === a) return cash;
  for (const asset of ASSETS) {
    const t = asset.tokens.find((x) => x.chain === chain && x.address.toLowerCase() === a);
    if (t) return t;
  }
  return { symbol: `${address.slice(0, 6)}…`, decimals: 18 };
}

const amt = (chain: VaultChainKey, token: string, raw: bigint) => {
  const t = tokenInfo(chain, token);
  return { token, amount: formatUnits(raw, t.decimals), symbol: t.symbol };
};
const fmt = (a: { amount: string; symbol: string }) => `${a.amount} ${a.symbol}`;

type Decoded = {
  eventName: string;
  args: Record<string, unknown>;
  transactionHash: string | null;
  blockNumber: bigint | null;
  logIndex: number | null;
};

/** Normalise one decoded vault log (no timestamp yet). Unknown events → null. */
export function normaliseVaultLog(
  chain: VaultChainKey,
  log: Decoded,
): Omit<VaultEvent, 'ts' | 'explorerUrl'> | null {
  const a = log.args;
  const cash = getChain(chain).cash;
  const base = {
    chain,
    txHash: log.transactionHash ?? '',
    block: log.blockNumber ?? 0n,
    logIndex: log.logIndex ?? 0,
  };
  switch (log.eventName) {
    case 'Executed':
    case 'OwnerExecuted': {
      const amounts = [
        amt(chain, a.tokenIn as string, a.amountIn as bigint),
        amt(chain, a.tokenOut as string, a.amountOut as bigint),
      ];
      const who = log.eventName === 'Executed' ? 'Agent' : 'You';
      return {
        ...base,
        kind: log.eventName === 'Executed' ? 'trade' : 'owner_trade',
        amounts,
        summary: `${who} swapped ${fmt(amounts[0]!)} for ${fmt(amounts[1]!)}`,
      };
    }
    case 'Bridged': {
      const amounts = cash ? [amt(chain, cash.address, a.amount as bigint)] : [];
      return {
        ...base,
        kind: 'bridge',
        amounts,
        summary: `Bridged ${amounts[0] ? fmt(amounts[0]) : 'cash'} out of ${getChain(chain).name}`,
      };
    }
    case 'Withdrawn': {
      const amounts = [amt(chain, a.token as string, a.amount as bigint)];
      return { ...base, kind: 'withdraw', amounts, summary: `Withdrew ${fmt(amounts[0]!)}` };
    }
    case 'PolicySet': {
      const usd = (k: string) => (cash ? formatUnits(a[k] as bigint, cash.decimals) : String(a[k]));
      return {
        ...base,
        kind: 'policy',
        amounts: [],
        summary: `Limits set: max trade $${usd('maxTradeUsdc')}, daily $${usd('dailyCapUsdc')}, bridge/day $${usd('dailyBridgeCapUsdc')}`,
      };
    }
    case 'AgentSet':
      return {
        ...base,
        kind: 'agent',
        amounts: [],
        summary: `Agent key set to ${a.agent as string}`,
      };
    case 'Paused':
      return {
        ...base,
        kind: 'pause',
        amounts: [],
        summary: 'Vault paused: agent trading stopped',
      };
    case 'Unpaused':
      return { ...base, kind: 'unpause', amounts: [], summary: 'Vault unpaused' };
    default:
      return null;
  }
}

function blockRange(
  chain: VaultChainKey,
  latest: bigint,
  env: Record<string, string | undefined>,
  lookback: bigint,
): bigint {
  const raw = env[`VAULT_EVENTS_FROM_BLOCK_${chain.toUpperCase()}`]?.trim();
  if (raw && /^\d+$/.test(raw)) return BigInt(raw);
  return latest > lookback ? latest - lookback : 0n;
}

async function readChain(
  chain: VaultChainKey,
  vault: Address,
  c: Reader,
  env: Record<string, string | undefined>,
  chunk: bigint,
  lookback: bigint,
): Promise<{ result: ChainResult; events: VaultEvent[] }> {
  const code = await c.getCode({ address: vault });
  if (!code || code === '0x') return { result: { chain, status: 'no_vault' }, events: [] };
  const cfg = getChain(chain);
  const cash = cfg.cash?.address.startsWith('0x') ? (cfg.cash.address as Address) : undefined;
  const owner = await c
    .readContract({ address: vault, abi: ownerAbi, functionName: 'owner' })
    .catch(() => undefined);
  const latest = await c.getBlockNumber();
  const from = blockRange(chain, latest, env, lookback);

  const vaultLogs: Decoded[] = [];
  const transfers: Decoded[] = [];
  for (let start = from; start <= latest; start += chunk) {
    const end = start + chunk - 1n < latest ? start + chunk - 1n : latest;
    const range = { fromBlock: start, toBlock: end };
    const [v, tin, tout] = await Promise.all([
      c.getLogs({ address: vault, events: vaultEventsAbi, ...range }),
      cash ? c.getLogs({ address: cash, event: transferEvent, args: { to: vault }, ...range }) : [],
      cash && owner
        ? c.getLogs({
            address: cash,
            event: transferEvent,
            args: { from: vault, to: owner },
            ...range,
          })
        : [],
    ]);
    vaultLogs.push(...(v as unknown as Decoded[]));
    transfers.push(...(tin as unknown as Decoded[]), ...(tout as unknown as Decoded[]));
  }

  const rows = vaultLogs.map((l) => normaliseVaultLog(chain, l)).filter((r) => r !== null);
  // A transfer in a tx that also emitted a vault event is part of that event (sell proceeds,
  // Withdrawn), so only stand-alone transfers count as deposits / withdrawals.
  const vaultTxs = new Set(rows.map((r) => r.txHash));
  for (const t of transfers) {
    if (!t.transactionHash || vaultTxs.has(t.transactionHash)) continue;
    const incoming = (t.args.to as string).toLowerCase() === vault.toLowerCase();
    const amounts = [amt(chain, cash!, t.args.value as bigint)];
    rows.push({
      chain,
      kind: incoming ? 'deposit' : 'withdraw',
      txHash: t.transactionHash,
      block: t.blockNumber ?? 0n,
      logIndex: t.logIndex ?? 0,
      amounts,
      summary: incoming ? `Deposited ${fmt(amounts[0]!)}` : `Withdrew ${fmt(amounts[0]!)}`,
    });
  }

  const times = new Map<bigint, string>();
  for (const b of new Set(rows.map((r) => r.block))) {
    const blk = await c.getBlock({ blockNumber: b });
    times.set(b, new Date(Number(blk.timestamp) * 1000).toISOString());
  }
  const events = rows.map((r) => ({
    ...r,
    ts: times.get(r.block)!,
    explorerUrl: `${cfg.explorerUrl}/tx/${r.txHash}`,
  }));
  return {
    result: { chain, status: 'ok', fromBlock: from.toString(), toBlock: latest.toString() },
    events,
  };
}

/** Newest-first activity of `vault` on every vault chain; each chain fails on its own. */
export async function readVaultEvents(
  vault: Address,
  opts: ReadOptions = {},
): Promise<{ chains: ChainResult[]; events: VaultEvent[] }> {
  const env = opts.env ?? process.env;
  const client = opts.client ?? defaultClient(env);
  const chunkEnv = env.VAULT_EVENTS_CHUNK?.trim();
  const chunk =
    opts.chunk ?? (chunkEnv && /^[1-9]\d*$/.test(chunkEnv) ? BigInt(chunkEnv) : 10_000n);
  const lookback = opts.lookback ?? 200_000n;
  const evm = VAULT_CHAINS.filter((c) => getChain(c).kind === 'evm');
  const settled = await Promise.all(
    evm.map((chain) =>
      readChain(chain, vault, client(chain), env, chunk, lookback).catch((err: unknown) => ({
        result: {
          chain,
          status: 'error' as const,
          error: err instanceof Error ? err.message.split('\n')[0]! : String(err),
        },
        events: [] as VaultEvent[],
      })),
    ),
  );
  const events = settled
    .flatMap((s) => s.events)
    .sort((a, b) =>
      a.ts !== b.ts
        ? a.ts < b.ts
          ? 1
          : -1
        : a.block !== b.block
          ? Number(b.block - a.block)
          : b.logIndex - a.logIndex,
    );
  return { chains: settled.map((s) => s.result), events };
}
