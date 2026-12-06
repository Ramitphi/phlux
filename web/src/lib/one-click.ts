// One-click Buy (WP-44): pure helpers for POST /v1/buy (agent WP-43).
// One wallet signature per click: a USDC EIP-2612 permit when the vault is short of cash (the agent
// pulls the shortfall into the vault), otherwise an OwnerAuth `intent`. No React here.
import { getAddress, type Address, type Hex } from 'viem';
import { getChain, type ChainKey } from '@phlux/config';
import type { OwnerAuth } from './buy';

export const BUY_CHAIN: ChainKey = 'base';
export const PERMIT_TTL_SEC = 30 * 60;
export const isAgentHandle = (h: string) => /^[a-z0-9-]{3,32}$/.test(h);

/** Cash the vault is missing for `need` (0n when funded; the full need while the balance is unknown). */
export const shortfall = (balance: bigint | null | undefined, need: bigint): bigint =>
  balance === null || balance === undefined ? need : balance >= need ? 0n : need - balance;

export const permitDeadline = (nowMs: number) => BigInt(Math.floor(nowMs / 1000) + PERMIT_TTL_SEC);

/** EIP-712 typed data for USDC `permit(owner, spender=agent, value, deadline)` (EIP-2612). */
export function permitTypedData(a: {
  owner: Address;
  spender: Address;
  value: bigint;
  nonce: bigint;
  deadline: bigint;
  /** From the token contract: name() / version(). */
  name: string;
  version: string;
  chain?: ChainKey;
}) {
  const c = getChain(a.chain ?? BUY_CHAIN);
  if (!c.cash || c.chainId == null) throw new Error(`${c.key} has no cash token`);
  return {
    domain: {
      name: a.name,
      version: a.version,
      chainId: c.chainId,
      verifyingContract: getAddress(c.cash.address),
    },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit' as const,
    message: {
      owner: getAddress(a.owner),
      spender: getAddress(a.spender),
      value: a.value,
      nonce: a.nonce,
      deadline: a.deadline,
    },
  };
}

/** The permit as sent to the agent (bigints as decimal strings). */
export interface PermitPayload {
  token: Address;
  owner: Address;
  spender: Address;
  value: string;
  nonce: string;
  deadline: string;
  signature: Hex;
}

export function permitPayload(
  td: ReturnType<typeof permitTypedData>,
  signature: Hex,
): PermitPayload {
  const m = td.message;
  return {
    token: td.domain.verifyingContract,
    owner: m.owner,
    spender: m.spender,
    value: m.value.toString(),
    nonce: m.nonce.toString(),
    deadline: m.deadline.toString(),
    signature,
  };
}

export interface BuyRequest {
  asset: string;
  side: 'buy';
  notionalUsd: number;
  chain: ChainKey;
  handle?: string;
  permit?: PermitPayload;
  auth?: OwnerAuth;
}

export function buildBuyBody(a: {
  asset: string;
  notionalUsd: number;
  handle?: string;
  permit?: PermitPayload;
  auth?: OwnerAuth;
}): BuyRequest {
  const handle = a.handle?.trim().toLowerCase();
  return {
    asset: a.asset,
    side: 'buy',
    notionalUsd: a.notionalUsd,
    chain: BUY_CHAIN,
    ...(handle && isAgentHandle(handle) ? { handle } : {}),
    ...(a.permit ? { permit: a.permit } : {}),
    ...(a.auth ? { auth: a.auth } : {}),
  };
}

export type BuyStepStatus = 'done' | 'sent' | 'skipped' | 'dry-run' | 'error';
export interface BuyStep {
  status: BuyStepStatus;
  message?: string;
  txHash?: string;
  txUrl?: string;
  ensUrl?: string;
  name?: string;
}
export interface BuyResponse {
  owner: Address;
  vault: Address | null;
  chain: ChainKey;
  steps: Partial<Record<'vault' | 'ens' | 'fund' | 'trade' | 'bridge' | 'fundingVault', BuyStep>>;
  decision?: string;
  reasons?: string[];
  /** Cross-chain funding (WP-63): the chain the cash was paid on. */
  fundingChain?: ChainKey;
  /** `bridging`: the cash is on its way; the agent buys when it lands. */
  status?: 'bridging';
}

export type RowTone = 'ok' | 'neutral' | 'bad';
export interface StepRow {
  key: 'vault' | 'ens' | 'fund' | 'bridge' | 'trade';
  tone: RowTone;
  title: string;
  notes: string[];
  link?: { href: string; label: string };
}

const ICON: Record<RowTone, string> = { ok: '✓', neutral: '–', bad: '✗' };
export const rowIcon = (t: RowTone) => ICON[t];

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const toneOf = (s: BuyStepStatus): RowTone =>
  s === 'done' || s === 'sent' ? 'ok' : s === 'error' ? 'bad' : 'neutral';

/** POST /v1/buy response → the progress list (plain words + links), in vault → ens → fund → trade order. */
export function buyStepRows(res: BuyResponse, notionalUsd: number, shortUsd?: number): StepRow[] {
  const chain = getChain(res.chain ?? BUY_CHAIN);
  const tx = (s: BuyStep) =>
    s.txUrl ?? (s.txHash ? `${chain.explorerUrl}/tx/${s.txHash}` : undefined);
  const rows: StepRow[] = [];
  const note = (s: BuyStep, fallback: string) => [s.message ?? fallback];

  const v = res.steps.vault;
  if (v) {
    const ok = toneOf(v.status) === 'ok';
    const href = res.vault ? `${chain.explorerUrl}/address/${res.vault}` : tx(v);
    rows.push({
      key: 'vault',
      tone: toneOf(v.status),
      title: ok ? 'Vault ready' : v.status === 'error' ? 'Vault could not be created' : 'Vault',
      notes: ok ? [] : note(v, v.status === 'dry-run' ? 'Not created: dry run.' : 'Not needed.'),
      ...(href ? { link: { href, label: `${chain.name} explorer` } } : {}),
    });
  }
  const e = res.steps.ens;
  if (e) {
    const ok = toneOf(e.status) === 'ok';
    const name = e.name ?? 'vault name';
    rows.push({
      key: 'ens',
      tone: toneOf(e.status),
      title: ok
        ? `Vault name ${name}`
        : e.status === 'error'
          ? `Could not register ${name}`
          : 'Vault name',
      notes: ok
        ? []
        : note(e, e.status === 'dry-run' ? 'Live ENS registration is off.' : 'Not registered.'),
      ...(e.ensUrl ? { link: { href: e.ensUrl, label: 'ENS' } } : {}),
    });
  }
  const f = res.steps.fund;
  if (f) {
    const ok = toneOf(f.status) === 'ok';
    const amount = usd(shortUsd ?? notionalUsd);
    const href = tx(f);
    rows.push({
      key: 'fund',
      tone: toneOf(f.status),
      title: ok
        ? `${amount} moved into your vault`
        : f.status === 'error'
          ? 'Could not move cash into your vault'
          : 'Cash',
      notes: ok
        ? []
        : note(
            f,
            f.status === 'skipped' ? 'Vault already had enough cash.' : 'Not moved: dry run.',
          ),
      ...(href ? { link: { href, label: 'tx' } } : {}),
    });
  }
  const b = res.steps.bridge;
  if (b) {
    const from = getChain(res.fundingChain ?? BUY_CHAIN).name;
    const ok = toneOf(b.status) === 'ok';
    rows.push({
      key: 'bridge',
      tone: toneOf(b.status),
      title: ok
        ? `Bridged ${usd(notionalUsd)} from ${from} to ${chain.name}`
        : b.status === 'error'
          ? `Could not bridge from ${from}`
          : `Bridge ${from} → ${chain.name}`,
      notes: ok ? [] : note(b, 'Not bridged: dry run.'),
      ...(b.txUrl ? { link: { href: b.txUrl, label: 'bridge tx' } } : {}),
    });
  }
  const t = res.steps.trade;
  if (t && res.status === 'bridging') {
    rows.push({
      key: 'trade',
      tone: 'neutral',
      title: `Buying on ${chain.name} as soon as your cash lands`,
      notes: t.message ? [t.message] : [],
    });
    return rows;
  }
  if (t) {
    const blocked = !!res.decision && res.decision !== 'execute' && t.status !== 'sent';
    const href = tx(t);
    const reasons = (res.reasons ?? []).slice(0, 4);
    rows.push({
      key: 'trade',
      tone: blocked ? 'bad' : t.status === 'dry-run' ? 'ok' : toneOf(t.status),
      title: blocked
        ? 'Trade blocked'
        : t.status === 'sent' || t.status === 'done'
          ? `Trade sent: ${usd(notionalUsd)}`
          : t.status === 'dry-run'
            ? 'Trade simulated (live trading is off)'
            : t.status === 'error'
              ? 'Trade failed'
              : 'Trade not executed',
      notes:
        blocked || t.status === 'error'
          ? [...(t.message ? [t.message] : []), ...reasons]
          : t.message
            ? [t.message]
            : [],
      ...(href ? { link: { href, label: 'tx' } } : {}),
    });
  }
  return rows;
}
