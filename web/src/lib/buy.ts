// One-button Buy (WP-41): pure helpers for the Vault → Cash → Buy flow on the Invest page.
// Contract: agent/src/api/accounts (WP-36, PR #49) and agent/src/executor (WP-17) result statuses.
// web must not import agent, so the shapes are copied here (loosely: unknown fields are ignored).
import {
  encodeFunctionData,
  formatUnits,
  getAddress,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
} from 'viem';
import { VAULT_CHAINS, factoryFor, getChain, type ChainKey } from '@phlux/config';
import type { BuyRequest, BuyResponse } from './one-click';

// EIP-3009 transferWithAuthorization (WP-53): the owner signs "move X cash from me to my vault";
// the agent only submits it. No spending permission (no approve/permit spender) is ever granted.
// EIP-712 name/version of each vault chain's cash token (verifyingContract = getChain(k).cash):
export const CASH_3009_DOMAINS: Partial<Record<ChainKey, { name: string; version: string }>> = {
  // Base USDC, verified on-chain (name(), version()):
  // https://basescan.org/token/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913#readProxyContract
  base: { name: 'USD Coin', version: '2' },
  // Robinhood Chain USDG (Paxos Global Dollar); the domain separator was verified on-chain to match:
  // https://robinhoodchain.blockscout.com/token/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
  robinhood: { name: 'Global Dollar', version: '1' },
  // Arbitrum native USDC (Circle FiatTokenV2_2):
  // https://arbiscan.io/token/0xaf88d065e77c8cC2239327C5EDb3A432268e5831#readProxyContract
  arbitrum: { name: 'USD Coin', version: '2' },
};
export const AUTH_TTL_SEC = 30 * 60;
/** Chains where the wallet can sign a transfer to the vault. */
export const supports3009 = (k: ChainKey) => !!CASH_3009_DOMAINS[k] && !!getChain(k).cash;

/** The signed transfer as sent to POST /v1/buy (`authorization`; bigints as decimal strings). */
export interface TransferAuthorization {
  chainId: number;
  token: Address;
  from: Address;
  to: Address;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
  signature: Hex;
}

/** 0x + 32 random bytes (EIP-3009 nonces are random bytes32, not sequential). */
export function authNonce(bytes?: Uint8Array): Hex {
  const b = bytes ?? crypto.getRandomValues(new Uint8Array(32));
  if (b.length !== 32) throw new Error('EIP-3009 nonce must be 32 bytes');
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** USDC to move into the vault: notional minus what it already holds, floored at 0. */
export const fundingValue = (need: bigint, vaultBalance: bigint | null | undefined): bigint =>
  vaultBalance == null ? need : vaultBalance >= need ? 0n : need - vaultBalance;

/** EIP-712 typed data for USDC `transferWithAuthorization(from, to=vault, value, …)` on `chain`. */
export function transferAuthTypedData(a: {
  from: Address;
  to: Address;
  value: bigint;
  nowMs: number;
  nonce: Hex;
  chain?: ChainKey;
}) {
  const c = getChain(a.chain ?? 'base');
  const d = CASH_3009_DOMAINS[c.key];
  if (!c.cash || c.chainId == null || !d)
    throw new Error(`${c.name} has no cash token with signed transfers`);
  return {
    domain: {
      name: d.name,
      version: d.version,
      chainId: c.chainId,
      verifyingContract: getAddress(c.cash.address),
    },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization' as const,
    message: {
      from: getAddress(a.from),
      to: getAddress(a.to),
      value: a.value,
      validAfter: 0n,
      validBefore: BigInt(Math.floor(a.nowMs / 1000) + AUTH_TTL_SEC),
      nonce: a.nonce,
    },
  };
}

export function authorizationPayload(
  td: ReturnType<typeof transferAuthTypedData>,
  signature: Hex,
): TransferAuthorization {
  const m = td.message;
  return {
    chainId: td.domain.chainId,
    token: td.domain.verifyingContract,
    from: m.from,
    to: m.to,
    value: m.value.toString(),
    validAfter: m.validAfter.toString(),
    validBefore: m.validBefore.toString(),
    nonce: m.nonce,
    signature,
  };
}

/** 0x2382…7F77 */
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const usd2 = (units: bigint, decimals: number) =>
  Number(formatUnits(units, decimals)).toLocaleString('en-US', { maximumFractionDigits: 2 });

/**
 * When the wallet lacks `chain`'s cash: a plain message, plus the first alternative chain (in
 * `candidates` order, e.g. the ranked quotes) where the wallet holds at least `need`. No bridging.
 */
export function walletShortMessage(a: {
  chain: ChainKey;
  have: bigint;
  need: bigint;
  walletBalances: Partial<Record<ChainKey, bigint>>;
  candidates: ChainKey[];
}): string {
  const c = getChain(a.chain);
  const cash = c.cash!;
  const head = `Best price is on ${c.name}, which uses ${cash.symbol}. You have $${usd2(a.have, cash.decimals)} ${cash.symbol} there and need $${usd2(a.need, cash.decimals)}.`;
  const alt = a.candidates.find(
    (k) => k !== a.chain && supports3009(k) && (a.walletBalances[k] ?? 0n) >= a.need,
  );
  if (!alt) return head;
  const ac = getChain(alt);
  return `${head} You do have ${ac.cash!.symbol} on ${ac.name}; buying there is the cheapest option you can pay for now.`;
}

/**
 * Cross-chain funding (WP-63): when the wallet lacks the buy chain's cash, the first other chain (in
 * `candidates` order) with a signed-transfer cash token where the wallet holds the full notional.
 * The agent bridges from there to the buy chain. null = nowhere to pay from.
 */
export function pickFundingChain(a: {
  chain: ChainKey;
  notionalUsd: number;
  walletBalances: Partial<Record<ChainKey, bigint>>;
  candidates: ChainKey[];
}): ChainKey | null {
  return (
    a.candidates.find(
      (k) =>
        k !== a.chain &&
        supports3009(k) &&
        (a.walletBalances[k] ?? 0n) >= cashUnits(a.notionalUsd, getChain(k).cash!.decimals),
    ) ?? null
  );
}

/** The sign prompt for a cross-chain buy. */
export function crossChainNote(a: {
  notionalUsd: number;
  from: ChainKey;
  to: ChainKey;
  vault: Address;
}): string {
  const f = getChain(a.from);
  const amount = a.notionalUsd.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `Sign to move $${amount} ${f.cash!.symbol} from ${f.name} into your Phlux vault ${shortAddr(a.vault)}. The agent bridges it to ${getChain(a.to).name} (≈$0.02) and buys there. No spending permission is granted.`;
}

export type AccountAction = 'open' | 'intent';

/** EIP-191 signature by `owner` over `message` (agent/src/accounts/auth.ts `OwnerAuth`). */
export interface OwnerAuth {
  owner: Address;
  message: string;
  signature: Hex;
}

/** GET /v1/accounts/:owner */
export interface Account {
  owner: Address;
  vault: Address | null;
  deployed: Partial<Record<ChainKey, boolean>>;
  ens?: string;
  /** Agent address (WP-43): the vault's agent. */
  agent?: Address;
}

/** An unsigned transaction the owner's wallet signs. */
export interface UnsignedTx {
  chain: ChainKey;
  chainId: number;
  to: Address;
  data: Hex;
  value?: string;
}

/** Same message the agent verifies (agent/src/accounts/auth.ts `authMessage`). */
export function ownerAuthMessage(a: {
  action: AccountAction;
  owner: string;
  timestamp: string;
  nonce: string;
}): string {
  return [
    'Phlux account',
    `action: ${a.action}`,
    `owner: ${getAddress(a.owner)}`,
    `timestamp: ${a.timestamp}`,
    `nonce: ${a.nonce}`,
  ].join('\n');
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** 16 random [A-Za-z0-9] chars (the agent accepts 8-64). */
export function randomNonce(len = 16, bytes?: Uint8Array): string {
  const b = bytes ?? crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b.slice(0, len), (x) => ALNUM[x % ALNUM.length]).join('');
}

/** Cash amount in base units for a USD notional (1 cash token = $1). */
export const cashUnits = (notionalUsd: number, decimals: number): bigint =>
  parseUnits(notionalUsd.toFixed(decimals), decimals);

export const formatCash = (units: bigint, decimals: number, symbol: string) =>
  `${Number(formatUnits(units, decimals)).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${symbol}`;

export type StepStatus = 'pending' | 'active' | 'done';
export interface Steps {
  vault: StepStatus;
  cash: StepStatus;
  buy: StepStatus;
}

/** Which of Vault → Cash → Buy is done / next, from the account and the vault's cash balance. */
export function stepState(a: {
  chain: ChainKey;
  account: Account | null | undefined;
  /** Vault cash balance in base units; null/undefined while unknown. */
  balance: bigint | null | undefined;
  need: bigint;
  bought?: boolean;
}): Steps {
  const vaultDone = !!a.account?.vault && a.account.deployed[a.chain] === true;
  if (!vaultDone)
    return { vault: a.account ? 'active' : 'pending', cash: 'pending', buy: 'pending' };
  if (a.balance === null || a.balance === undefined)
    return { vault: 'done', cash: 'pending', buy: 'pending' };
  if (a.balance < a.need) return { vault: 'done', cash: 'active', buy: 'pending' };
  return { vault: 'done', cash: 'done', buy: a.bought ? 'done' : 'active' };
}

const isTx = (x: unknown): x is UnsignedTx => {
  const t = x as Partial<UnsignedTx> | null;
  return (
    !!t &&
    typeof t.to === 'string' &&
    /^0x[0-9a-fA-F]{40}$/.test(t.to) &&
    typeof t.data === 'string' &&
    t.data.startsWith('0x') &&
    t.data.length > 2
  );
};

/**
 * The createVault tx for `chain` from a POST /v1/accounts response. Accepts `txs` (unsigned
 * txs for the owner) or `vaults` (CreateVaultPlan[]); entries without to+data are skipped.
 */
export function pickOpenTx(res: unknown, chain: ChainKey): UnsignedTx | null {
  const r = (res ?? {}) as { txs?: unknown; vaults?: unknown };
  for (const list of [r.txs, r.vaults]) {
    if (!Array.isArray(list)) continue;
    const hit = list.find(
      (t) =>
        isTx(t) &&
        (t as UnsignedTx).chain === chain &&
        (t as { status?: string }).status !== 'exists',
    ) as UnsignedTx | undefined;
    if (hit) return { ...hit, chainId: hit.chainId ?? getChain(chain).chainId! };
  }
  return null;
}

const FACTORY_ABI = parseAbi([
  'function createVault(address owner, address agent) returns (address vault)',
]);
const ERC20_ABI = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);
export const BALANCE_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);

/** PhluxVaultFactory on `chain` (@phlux/config deployments); throws where none is deployed. */
export function factory(chain: ChainKey): Address {
  const f = factoryFor(chain);
  if (!f) throw new Error(`No vault factory deployed on ${chain}`);
  return f;
}

/** Chains a user can pay from: vault chains with stock trading and a cash token (base, robinhood). */
export const PAY_CHAINS: ChainKey[] = VAULT_CHAINS.filter(
  (k) => getChain(k).tradeable && !!getChain(k).cash,
);

/**
 * Default "Pay from" chain: where the vault already holds the most cash, else Base, else the
 * quote winner. (The ask quote assumes cash on every chain, so its winner is only a last resort.)
 */
export function defaultPayChain(
  balances: Partial<Record<ChainKey, bigint | undefined>>,
  winner: ChainKey,
): ChainKey {
  let best: ChainKey | null = null;
  for (const k of PAY_CHAINS) {
    const b = balances[k] ?? 0n;
    if (b > 0n && (best === null || b > (balances[best] ?? 0n))) best = k;
  }
  if (best) return best;
  if (PAY_CHAINS.includes('base')) return 'base';
  return PAY_CHAINS.includes(winner) ? winner : (PAY_CHAINS[0] ?? winner);
}

/** The chain/venue the agent actually traded on: the execution's chain, else its rank-1 route. */
export function usedRoute(res: {
  execution?: unknown;
  pipeline?: { ranked?: { chain?: string; venue?: string }[] };
}): { chain: string; venue?: string } | null {
  const exec = (res.execution ?? {}) as { chain?: unknown };
  const top = res.pipeline?.ranked?.[0];
  const chain = typeof exec.chain === 'string' ? exec.chain : top?.chain;
  return chain ? { chain, venue: top?.chain === chain ? top.venue : undefined } : null;
}

/** Policy reasons worth showing when the agent did not execute (first `max` lines). */
export const notExecutedReasons = (
  res: { decision?: string; pipeline?: { reasons?: string[] } },
  max = 4,
): string[] =>
  res.decision && res.decision !== 'execute' ? (res.pipeline?.reasons ?? []).slice(0, max) : [];

/** Fallback when the agent returns no tx: the owner calls createVault(owner, agent) directly. */
export function createVaultTx(chain: ChainKey, owner: Address, agent: Address): UnsignedTx {
  return {
    chain,
    chainId: getChain(chain).chainId!,
    to: factory(chain),
    data: encodeFunctionData({
      abi: FACTORY_ABI,
      functionName: 'createVault',
      args: [owner, agent],
    }),
  };
}

/** ERC-20 transfer(vault, amount) of the chain's cash token. */
export function depositTx(chain: ChainKey, vault: Address, amount: bigint): UnsignedTx {
  const cash = getChain(chain).cash;
  if (!cash) throw new Error(`${chain} has no cash token configured`);
  return {
    chain,
    chainId: getChain(chain).chainId!,
    to: cash.address as Address,
    data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [vault, amount] }),
  };
}

export type ResultTone = 'ok' | 'warn' | 'bad';
export interface ResultCopy {
  tone: ResultTone;
  title: string;
  lines: string[];
  link?: { href: string; label: string };
}

type Exec = Record<string, unknown> & { status?: string };
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** Executor result (or the accounts route's skipped / not-configured shapes) → user copy. */
export function resultCopy(exec: unknown, chain?: ChainKey): ResultCopy {
  const e = (exec ?? {}) as Exec;
  const sim = e.simulation as { ok?: boolean; revertReason?: string } | undefined;
  const explorer = chain ? getChain(chain).explorerUrl : undefined;
  switch (e.status) {
    case 'dry_run':
      return {
        tone: 'warn',
        title: 'Simulated OK, live trading is off',
        lines: [
          `Min out: ${str(e.minOut) ?? '—'} (base units)`,
          `Simulation: ${sim ? (sim.ok ? 'passed' : `reverted: ${sim.revertReason ?? 'unknown'}`) : '—'}`,
        ],
      };
    case 'sent': {
      const hash = str(e.txHash);
      const href = str(e.txUrl) ?? (hash && explorer ? `${explorer}/tx/${hash}` : undefined);
      return {
        tone: 'ok',
        title: 'Order sent',
        lines: hash ? [`Tx ${hash}`] : [],
        ...(href ? { link: { href, label: 'View on explorer' } } : {}),
      };
    }
    case 'needs_rebalance': {
      const plan = e.plan as { from?: string } | null | undefined;
      const usd = typeof e.shortfallUsd === 'number' ? `$${e.shortfallUsd.toFixed(2)}` : 'cash';
      return {
        tone: 'warn',
        title: plan?.from ? `Move ${usd} cash from ${plan.from} first` : `Short ${usd} of cash`,
        lines: plan?.from ? [] : ['Deposit more cash into your vault on this chain.'],
      };
    }
    case 'insufficient_balance':
      return { tone: 'bad', title: 'Not enough balance in the vault', lines: [] };
    case 'blocked': {
      const v = Array.isArray(e.violations) ? (e.violations as string[]) : [];
      const r = Array.isArray(e.reasons) ? (e.reasons as string[]) : [];
      return { tone: 'bad', title: 'Blocked by policy', lines: [...v, ...r] };
    }
    case 'simulation_failed':
      return {
        tone: 'bad',
        title: 'Simulation failed, nothing was sent',
        lines: [sim?.revertReason ?? 'unknown revert reason'],
      };
    case 'skipped':
      return { tone: 'warn', title: 'Not executed', lines: [str(e.reason) ?? ''].filter(Boolean) };
    case 'not-configured':
      return {
        tone: 'warn',
        title: 'Executor not configured on the agent',
        lines: [str(e.message) ?? ''].filter(Boolean),
      };
    case 'failed':
      return {
        tone: 'bad',
        title: 'Execution failed',
        lines: [str(e.message) ?? ''].filter(Boolean),
      };
    default:
      return {
        tone: 'bad',
        title: 'Unexpected response from the agent',
        lines: [e.status ? `status: ${e.status}` : 'no execution result'],
      };
  }
}

const OLD_AGENT =
  'This agent does not accept signed USDC transfers to your vault yet (it needs an update). Nothing was moved.';

/** Agent API error body → readable sentence (accounts route codes). */
export function buyErrorMessage(status: number, body: Record<string, unknown>): string {
  const msg = str(body.message);
  switch (body.error) {
    case 'unauthorized':
      // An agent without WP-52 strips `authorization` and asks for a permit: never fall back to one.
      return /permit/i.test(msg ?? '')
        ? OLD_AGENT
        : (msg ?? 'The agent did not accept the signature.');
    case 'expired':
      return 'Signature expired (older than 5 minutes). Try again.';
    case 'replayed':
      return 'That signature was already used. Try again.';
    case 'bad_signature':
    case 'bad_message':
      return `The agent rejected the wallet signature${msg ? `: ${msg}` : '.'}`;
    case 'not_owner':
      return msg ?? 'The signature is for a different wallet.';
    case 'invalid_body':
      if (/authori[sz]ation/i.test(msg ?? JSON.stringify(body.issues ?? ''))) return OLD_AGENT;
      return 'The request was rejected as invalid.';
    case 'unknown_asset':
    case 'no_asset':
      return msg ?? 'Unknown asset.';
  }
  if (status === 402) return 'The agent asked for an x402 payment instead of a signature.';
  if (status === 429) return 'Rate limited. Wait a few seconds and try again.';
  if (typeof body.error === 'string') return msg ?? `Agent API error: ${body.error}`;
  return `Agent API error (${status}).`;
}

/** POST /v1/accounts/:owner/intents (fields the UI reads). */
export interface IntentResponse {
  decision?: string;
  execution?: unknown;
  pipeline?: { reasons?: string[]; ranked?: { chain?: string; venue?: string }[] };
}

export class BuyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Accounts API client. Plain fetch; no mock fallback (unreachable → BuyError). */
export function createBuyClient(baseUrl = '', fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const base = baseUrl.replace(/\/$/, '');
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    if (!base)
      throw new BuyError(0, 'Agent API URL is not configured (NEXT_PUBLIC_AGENT_API_URL).');
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      throw new BuyError(0, `Agent API unreachable at ${base}. Is it deployed?`);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new BuyError(res.status, buyErrorMessage(res.status, body));
    return body as T;
  }
  const post = <T>(path: string, body: unknown) =>
    call<T>(path, { method: 'POST', body: JSON.stringify(body) });
  return {
    account: (owner: Address) => call<Account>(`/v1/accounts/${owner}`),
    open: (auth: OwnerAuth, chains: ChainKey[]) => post<unknown>('/v1/accounts', { auth, chains }),
    intent: (owner: Address, body: { asset: string; notionalUsd: number; auth: OwnerAuth }) =>
      post<IntentResponse>(`/v1/accounts/${owner}/intents`, {
        ...body,
        side: 'buy',
      }),
    /** One-click Buy (WP-43): vault + ENS + fund + trade in one call. */
    buy: (body: BuyRequest & { authorization?: TransferAuthorization }) =>
      post<BuyResponse>('/v1/buy', body),
  };
}

export const buyApi = createBuyClient(process.env.NEXT_PUBLIC_AGENT_API_URL);
