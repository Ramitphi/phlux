'use client';

// One "Buy" button for an EVM winner (WP-41): Vault → Cash → Buy. The USER's wallet signs every
// transaction and message; this component never holds a key or broadcasts on its own.
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAddress, isAddress, type Address } from 'viem';
import {
  useAccount,
  useConnect,
  usePublicClient,
  useReadContract,
  useSendTransaction,
  useSignMessage,
  useSwitchChain,
} from 'wagmi';
import { getChain, type ChainKey } from '@phlux/config';
import {
  BALANCE_ABI,
  buyApi,
  cashUnits,
  createVaultTx,
  depositTx,
  formatCash,
  ownerAuthMessage,
  pickOpenTx,
  randomNonce,
  resultCopy,
  stepState,
  type AccountAction,
  type ResultCopy,
  type StepStatus,
  type UnsignedTx,
} from '@/lib/buy';

const BTN =
  'rounded-md border border-line bg-accent px-4 py-2 font-semibold text-ink disabled:opacity-40';
const TONE = {
  ok: 'border-ink bg-accent text-ink',
  warn: 'border-warn bg-warn/10 text-warn',
  bad: 'border-reject bg-reject/10 text-reject',
};
const STEP_TONE: Record<StepStatus, string> = {
  done: 'border-ink bg-accent text-ink',
  active: 'border-brand text-brand',
  pending: 'border-rule text-muted',
};

// Fallback only: the Phlux trade-only agent key written into a vault the owner creates directly.
const AGENT_ENV = process.env.NEXT_PUBLIC_PHLUX_AGENT_ADDRESS ?? '';

const walletErr = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string };
  return x.shortMessage ?? x.message ?? String(e);
};

function Stepper({ steps }: { steps: Record<'vault' | 'cash' | 'buy', StepStatus> }) {
  const items = [
    ['1', 'Vault', steps.vault],
    ['2', 'Cash', steps.cash],
    ['3', 'Buy', steps.buy],
  ] as const;
  return (
    <ol className="flex gap-2 text-xs" aria-label="Buy steps">
      {items.map(([n, label, s]) => (
        <li key={n} className={`flex-1 border px-2 py-1 font-medium ${STEP_TONE[s]}`}>
          {n} · {label} <span className="font-normal">{s === 'done' ? '✓' : s === 'active' ? '…' : ''}</span>
        </li>
      ))}
    </ol>
  );
}

function ResultBox({ copy, decision }: { copy: ResultCopy; decision?: string }) {
  return (
    <div className={`space-y-1 border p-3 text-sm ${TONE[copy.tone]}`} role="status">
      <p className="font-medium">{copy.title}</p>
      {decision && <p className="text-xs">Decision: {decision}</p>}
      {copy.lines.map((l) => (
        <p key={l} className="break-all text-xs">
          {l}
        </p>
      ))}
      {copy.link && (
        <a href={copy.link.href} target="_blank" rel="noreferrer" className="text-xs underline">
          {copy.link.label}
        </a>
      )}
    </div>
  );
}

export function BuyPanel(p: { chain: ChainKey; asset: string; notionalUsd: number; venue: string }) {
  const cfg = getChain(p.chain);
  const cash = cfg.cash!;
  const chainId = cfg.chainId!;
  const { address, chainId: walletChain, isConnected } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { signMessageAsync } = useSignMessage();
  const pub = usePublicClient({ chainId });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<{ copy: ResultCopy; decision?: string } | null>(null);

  const acct = useQuery({
    queryKey: ['phlux-account', address],
    queryFn: () => buyApi.account(address!),
    enabled: !!address,
  });
  const vault = acct.data?.vault ?? null;
  const deployed = acct.data?.deployed[p.chain] === true;
  const bal = useReadContract({
    address: cash.address as Address,
    abi: BALANCE_ABI,
    functionName: 'balanceOf',
    args: vault ? [vault] : undefined,
    chainId,
    query: { enabled: !!vault && deployed },
  });
  const need = cashUnits(p.notionalUsd, cash.decimals);
  const steps = stepState({
    chain: p.chain,
    account: acct.data,
    balance: bal.data,
    need,
    bought: !!result,
  });

  if (!isConnected || !address) {
    const c = connectors[0];
    return (
      <button className={BTN} disabled={!c || connecting} onClick={() => c && connect({ connector: c })}>
        Connect wallet to buy
      </button>
    );
  }
  const owner = getAddress(address);

  async function sign(action: AccountAction) {
    const message = ownerAuthMessage({
      action,
      owner,
      timestamp: new Date().toISOString(),
      nonce: randomNonce(),
    });
    return { owner, message, signature: await signMessageAsync({ message }) };
  }

  async function send(tx: UnsignedTx) {
    if (walletChain !== tx.chainId) await switchChainAsync({ chainId: tx.chainId });
    const hash = await sendTransactionAsync({
      to: tx.to,
      data: tx.data,
      value: tx.value ? BigInt(tx.value) : undefined,
      chainId: tx.chainId,
    });
    const receipt = await pub!.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`Transaction reverted (${hash})`);
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(walletErr(e));
    } finally {
      setBusy(null);
    }
  }

  const createVault = () =>
    run('Creating vault…', async () => {
      const res = await buyApi.open(await sign('open'), [p.chain]);
      const plan = (res as { vaults?: { chain: string; status?: string }[] }).vaults?.find(
        (v) => v.chain === p.chain,
      );
      if (plan?.status !== 'exists' && plan?.status !== 'sent') {
        const tx =
          pickOpenTx(res, p.chain) ??
          (isAddress(AGENT_ENV) ? createVaultTx(p.chain, owner, AGENT_ENV) : null);
        if (!tx) throw new Error('The agent returned no vault transaction to sign.');
        await send(tx);
      }
      await acct.refetch();
    });

  const deposit = () =>
    run('Depositing…', async () => {
      const units = cashUnits(Number(amount), cash.decimals);
      if (units <= 0n) throw new Error('Enter an amount above zero.');
      await send(depositTx(p.chain, vault!, units));
      await bal.refetch();
    });

  const buy = () =>
    run('Buying…', async () => {
      setResult(null);
      const auth = await sign('intent');
      const res = await buyApi.intent(owner, { asset: p.asset, notionalUsd: p.notionalUsd, auth });
      const copy = resultCopy(res.execution, p.chain);
      // Not executed (e.g. wait: MARKET_CLOSED): show the policy reasons too.
      const why = res.decision !== 'execute' ? (res.pipeline?.reasons ?? []) : [];
      setResult({ copy: { ...copy, lines: [...copy.lines, ...why] }, decision: res.decision });
    });

  const shortfall = bal.data !== undefined && bal.data < need ? need - bal.data : 0n;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Buy ${p.notionalUsd} of {p.asset} on {p.venue} · {cfg.name}, from your own vault.
      </p>
      <Stepper steps={steps} />
      {acct.isLoading && <p className="text-sm text-muted">Loading your account…</p>}
      {acct.error && <ErrorText>{(acct.error as Error).message}</ErrorText>}
      {acct.data && !vault && (
        <ErrorText>The agent has no vault factory configured, so no vault can be opened.</ErrorText>
      )}

      {steps.vault === 'active' && vault !== null && (
        <button className={BTN} disabled={!!busy} onClick={createVault}>
          {busy ?? 'Create my vault (one-time, ~$0.10 gas)'}
        </button>
      )}

      {steps.cash === 'active' && (
        <div className="space-y-2">
          <p className="text-sm">
            Vault holds {formatCash(bal.data ?? 0n, cash.decimals, cash.symbol)}; this buy needs{' '}
            {formatCash(need, cash.decimals, cash.symbol)}.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              placeholder={`${cash.symbol} amount, e.g. ${formatCash(shortfall, cash.decimals, '').trim()}`}
              className="w-full rounded-md border border-line bg-bg px-3 py-2 font-mono text-sm outline-none focus:border-muted"
            />
            <button
              className={`shrink-0 ${BTN}`}
              disabled={!!busy || !(Number(amount) > 0)}
              onClick={deposit}
            >
              {busy ?? `Deposit ${cash.symbol}`}
            </button>
          </div>
        </div>
      )}

      {(steps.buy === 'active' || steps.buy === 'done') && (
        <button className={BTN} disabled={!!busy} onClick={buy}>
          {busy ?? 'Buy'}
        </button>
      )}

      {err && <ErrorText>{err}</ErrorText>}
      {result && <ResultBox copy={result.copy} decision={result.decision} />}
    </div>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-md border border-reject/40 bg-reject/10 p-3 text-sm text-reject">
      {children}
    </p>
  );
}
