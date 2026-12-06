// Production wiring for the scheduler: factory logs, viem balance reads, Uniswap quotes, executeTrade,
// LI.FI bridge via PhluxVault.bridgeCash, HCS mirror reads + publish. Tests inject fakes instead.
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  fallback,
  getAddress,
  http,
  parseAbiItem,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  ASSETS,
  FACTORY_DEPLOYMENTS,
  VAULT_CHAINS,
  factoryFor,
  getChain,
  rpcUrlsFor,
  type ChainKey,
} from '@phlux/config';
import { createUniswapVenue } from '../venues/uniswap';
import { executeTrade, explainError, vaultAbi } from '../executor';
import { referencePrice } from '../reference/crosscheck';
import { loadReferenceSources } from '../registry';
import { loadEnv } from '../env';
import { hcsLoggerFromEnv, type HcsLogger } from '../hedera/hcs';
import { MIRROR_URLS, parseMirrorPage } from '../hedera/hcs/mirror';
import { withTimeout } from '../pipeline';
import type { VaultDecisionRecord } from '../hedera/hcs/schema';
import {
  TRADE_CHAINS,
  type Balances,
  type PastRecord,
  type SchedulerDeps,
  type VaultRef,
} from './index';

type Env = Record<string, string | undefined>;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const vaultCreated = parseAbiItem(
  'event VaultCreated(address indexed owner, address indexed vault)',
);
// LI.FI quote API: https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer
const LIFI_QUOTE = 'https://li.quest/v1/quote';

const client = (chain: ChainKey, env: Env) =>
  createPublicClient({ transport: fallback(rpcUrlsFor(chain, env).map((u) => http(u))) });

/** `SCHEDULER_VAULTS`: comma list of `owner:vault` or `vault`. */
export function parseVaultList(raw: string | undefined): VaultRef[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().split(':'))
    .flatMap(([a, b]) => {
      const [owner, vault] = b ? [a, b] : [undefined, a];
      if (!vault || !ADDR.test(vault) || (owner && !ADDR.test(owner))) return [];
      return [{ vault: getAddress(vault), ...(owner ? { owner: getAddress(owner) } : {}) }];
    });
}

async function factoryVaults(chain: ChainKey, env: Env): Promise<VaultRef[]> {
  const factory = factoryFor(chain);
  const dep = FACTORY_DEPLOYMENTS[chain];
  if (!factory || !dep) return [];
  const c = client(chain, env);
  const latest = await c.getBlockNumber();
  const chunk = BigInt(Number(env.SCHEDULER_LOG_CHUNK) || 10_000);
  const out: VaultRef[] = [];
  const ranges: [bigint, bigint][] = [];
  for (let s = BigInt(dep.block); s <= latest; s += chunk)
    ranges.push([s, s + chunk - 1n < latest ? s + chunk - 1n : latest]);
  if (ranges.length > 400)
    throw new Error(`${ranges.length} log chunks on ${chain}; set SCHEDULER_VAULTS`);
  for (let i = 0; i < ranges.length; i += 10) {
    const logs = await Promise.all(
      ranges
        .slice(i, i + 10)
        .map(([fromBlock, toBlock]) =>
          c.getLogs({ address: factory, event: vaultCreated, fromBlock, toBlock }),
        ),
    );
    for (const l of logs.flat()) out.push({ vault: l.args.vault!, owner: l.args.owner! });
  }
  return out;
}

export async function discoverVaults(env: Env): Promise<{ vaults: VaultRef[]; notes: string[] }> {
  const notes: string[] = [];
  const found = new Map<string, VaultRef>();
  const add = (r: VaultRef) => {
    const k = r.vault.toLowerCase();
    found.set(k, { ...r, owner: r.owner ?? found.get(k)?.owner });
  };
  for (const chain of TRADE_CHAINS) {
    try {
      (await withTimeout(factoryVaults(chain, env), 20_000, `${chain} factory logs`)).forEach(add);
    } catch (e) {
      notes.push(
        `factory logs unavailable on ${chain} (${(e as Error).message.slice(0, 120)}); using SCHEDULER_VAULTS`,
      );
    }
  }
  parseVaultList(env.SCHEDULER_VAULTS).forEach(add);
  return { vaults: [...found.values()], notes };
}

export async function readBalances(vault: Address, env: Env): Promise<Balances> {
  const bal = (chain: ChainKey, token: Address) =>
    client(chain, env)
      .readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [vault] })
      .catch(() => 0n);
  const cashChains = VAULT_CHAINS.filter((c) => getChain(c).cash?.address.startsWith('0x'));
  const cash = Object.fromEntries(
    await Promise.all(
      cashChains.map(async (c) => {
        const t = getChain(c).cash!;
        return [c, Number(await bal(c, t.address as Address)) / 10 ** t.decimals] as const;
      }),
    ),
  );
  const tokens = ASSETS.flatMap((a) => a.tokens).filter((t) =>
    (TRADE_CHAINS as readonly string[]).includes(t.chain),
  );
  const amounts = await Promise.all(tokens.map((t) => bal(t.chain, t.address as Address)));
  const holdings = tokens
    .map((token, i) => ({
      token,
      amount: amounts[i]!.toString(),
      shares: Number(amounts[i]) / 10 ** token.decimals,
    }))
    .filter((h) => h.shares > 0);
  return { cash, holdings };
}

/** LI.FI cash bridge from the vault on `from` to the same vault address on `to`, via bridgeCash. */
export async function bridgeCash(
  p: { vault: Address; from: ChainKey; to: ChainKey; amount: bigint; live: boolean },
  env: Env,
  fetchFn: typeof fetch = fetch,
): Promise<{ status: 'sent' | 'dry_run' | 'failed'; txHash?: Hex; error?: string }> {
  try {
    const [a, b] = [getChain(p.from), getChain(p.to)];
    const q = new URLSearchParams({
      fromChain: String(a.chainId),
      toChain: String(b.chainId),
      fromToken: a.cash!.address,
      toToken: b.cash!.address,
      fromAmount: p.amount.toString(),
      fromAddress: p.vault,
      toAddress: p.vault,
    });
    const res = await fetchFn(`${LIFI_QUOTE}?${q}`, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`LI.FI quote ${res.status}`);
    const j = (await res.json()) as {
      transactionRequest?: { to: Address; data: Hex; value?: string };
    };
    const tx = j.transactionRequest;
    if (!tx?.to || !tx.data) throw new Error('LI.FI quote has no transactionRequest');
    if (BigInt(tx.value ?? '0') !== 0n) throw new Error('LI.FI route needs native value');
    const data = encodeFunctionData({
      abi: vaultAbi,
      functionName: 'bridgeCash',
      args: [tx.to, tx.data, p.amount],
    });
    const c = client(p.from, env);
    const key = env.AGENT_PRIVATE_KEY as Hex | undefined;
    const from = (env.AGENT_ADDRESS ?? (key ? privateKeyToAccount(key).address : undefined)) as
      Address | undefined;
    if (from) await c.call({ account: from, to: p.vault, data });
    const live = p.live && !!key && (env.EXECUTE_LIVE ?? '').trim().toLowerCase() !== 'false';
    if (!live) return { status: 'dry_run' };
    const wallet = createWalletClient({
      account: privateKeyToAccount(key!),
      chain: defineChain({
        id: a.chainId!,
        name: a.name,
        nativeCurrency: { name: a.nativeSymbol, symbol: a.nativeSymbol, decimals: 18 },
        rpcUrls: { default: { http: rpcUrlsFor(p.from, env) } },
      }),
      transport: http(rpcUrlsFor(p.from, env)[0]),
    });
    const txHash = await wallet.sendTransaction({ to: p.vault, data });
    const r = await c.waitForTransactionReceipt({ hash: txHash });
    return r.status === 'success'
      ? { status: 'sent', txHash }
      : { status: 'failed', txHash, error: 'reverted onchain' };
  } catch (e) {
    return { status: 'failed', error: explainError(e) };
  }
}

/** In-process copy of published scheduler records: covers dry-run HCS and mirror lag. */
const local: (PastRecord & { vault: string })[] = [];

/** Scheduler records for `vault` in the last `sinceMs` from the mirror node, newest first. */
export async function readHistory(
  vault: Address,
  env: Env,
  sinceMs = 7 * 3600_000,
  fetchFn: typeof fetch = fetch,
): Promise<PastRecord[]> {
  const v = vault.toLowerCase();
  const mine = local.filter((r) => r.vault === v);
  const topic = env.HCS_TOPIC_ID?.trim();
  if (!topic || !/^\d+\.\d+\.\d+$/.test(topic)) return mine;
  const network = env.HEDERA_NETWORK === 'testnet' ? 'testnet' : 'mainnet';
  const since = ((Date.now() - sinceMs) / 1000).toFixed(9);
  let next: string | null =
    `/api/v1/topics/${topic}/messages?limit=100&order=desc&timestamp=gte:${since}`;
  const rows: PastRecord[] = [];
  for (let page = 0; next && page < 10; page++) {
    const res = await fetchFn(`${MIRROR_URLS[network]}${next}`, {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) break;
    const body = (await res.json()) as { links?: { next: string | null } };
    for (const e of parseMirrorPage({
      ...body,
      messages: [...((body as { messages?: unknown[] }).messages ?? [])].reverse(),
    })) {
      const m = e.message;
      if (m.kind === 'decision' && m.scheduler && m.vault?.toLowerCase() === v)
        rows.push({ ts: m.ts, scheduler: m.scheduler });
    }
    next = body.links?.next ?? null;
  }
  const seen = new Set(rows.map((r) => `${r.ts}|${r.scheduler.action}`));
  return [...rows, ...mine.filter((r) => !seen.has(`${r.ts}|${r.scheduler.action}`))].sort((x, y) =>
    y.ts.localeCompare(x.ts),
  );
}

let hcs: HcsLogger | undefined;

export function liveSchedulerDeps(env: Env): SchedulerDeps {
  hcs ??= hcsLoggerFromEnv(loadEnv(env));
  const venue = createUniswapVenue();
  const sources = loadReferenceSources();
  return {
    discover: () => discoverVaults(env),
    balances: (v) => readBalances(v, env),
    quote: (req) => withTimeout(venue.quote(req), 8_000, `uniswap ${req.token.chain}`),
    reference: async (asset) =>
      withTimeout(referencePrice(asset, await sources), 8_000, 'reference'),
    trade: (req) => executeTrade(req, { env }),
    bridge: (p) => bridgeCash(p, env),
    history: (v) => readHistory(v, env),
    async publish(rec: VaultDecisionRecord) {
      if (rec.scheduler)
        local.unshift({ vault: rec.vault!.toLowerCase(), ts: rec.ts, scheduler: rec.scheduler });
      const topic = env.HCS_TOPIC_ID?.trim() || (hcs!.dryRun ? '0.0.0' : undefined);
      if (topic) await withTimeout(hcs!.publish(topic, rec), 10_000, 'hcs publish');
    },
  };
}
