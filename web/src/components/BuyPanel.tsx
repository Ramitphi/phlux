'use client';

// One "Buy" button for an EVM winner (WP-41): Vault → Cash → Buy. The USER's wallet signs every
// transaction and message; this component never holds a key or broadcasts on its own.
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAddress, isAddress, zeroAddress, type Address } from 'viem';
import {
  useAccount,
  useConnect,
  usePublicClient,
  useReadContracts,
  useSendTransaction,
  useSignMessage,
  useSwitchChain,
} from 'wagmi';
import { getChain, type ChainKey } from '@phlux/config';
import {
  BALANCE_ABI,
  PAY_CHAINS,
  defaultPayChain,
  notExecutedReasons,
  usedRoute,
  buyApi,
  cashUnits,
  createVaultTx,
  depositTx,
  formatCash,
  isAgentHandle,
  ownerAuthMessage,
  pickEns,
  pickOpenTx,
  randomNonce,
  resultCopy,
  stepState,
  type AccountAction,
  type EnsResult,
  type ResultCopy,
  type StepStatus,
  type UnsignedTx,
} from '@/lib/buy';
import { OnboardEnsResult, OnboardNameInput } from '@/components/OnboardEnsResult';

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

export function BuyPanel(p: { winner: ChainKey; asset: string; notionalUsd: number; venue: string }) {
  const { address, chainId: walletChain, isConnected } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { signMessageAsync } = useSignMessage();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [picked, setPicked] = useState<ChainKey | null>(null);
  const [result, setResult] = useState<{ copy: ResultCopy; decision?: string } | null>(null);
  const [handle, setHandle] = useState('');
  const [ens, setEns] = useState<EnsResult | null>(null);

  const acct = useQuery({
    queryKey: ['phlux-account', address],
    queryFn: () => buyApi.account(address!),
    enabled: !!address,
  });
  const vault = acct.data?.vault ?? null;
  // Vault cash on every pay chain, to default "Pay from" to where the money already is.
  const bals = useReadContracts({
    contracts: PAY_CHAINS.map((k) => ({
      address: getChain(k).cash!.address as Address,
      abi: BALANCE_ABI,
      functionName: 'balanceOf' as const,
      args: [vault ?? zeroAddress] as const,
      chainId: getChain(k).chainId!,
    })),
    query: { enabled: !!vault },
  });
  const balances = Object.fromEntries(
    PAY_CHAINS.map((k, i) => [
      k,
      acct.data?.deployed[k] ? (bals.data?.[i]?.result as bigint | undefined) : 0n,
    ]),
  ) as Partial<Record<ChainKey, bigint | undefined>>;
  const chain = picked ?? defaultPayChain(balances, p.winner);
  const cfg = getChain(chain);
  const cash = cfg.cash!;
  const pub = usePublicClient({ chainId: cfg.chainId! });
  const deployed = acct.data?.deployed[chain] === true;
  const bal = { data: deployed ? balances[chain] : undefined, refetch: bals.refetch };
  const need = cashUnits(p.notionalUsd, cash.decimals);
  const steps = stepState({
    chain,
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
      const res = await buyApi.open(await sign('open'), [chain], handle || undefined);
      setEns(pickEns(res));
      const plan = (res as { vaults?: { chain: string; status?: string }[] }).vaults?.find(
        (v) => v.chain === chain,
      );
      if (plan?.status !== 'exists' && plan?.status !== 'sent') {
        const tx =
          pickOpenTx(res, chain) ??
          (isAddress(AGENT_ENV) ? createVaultTx(chain, owner, AGENT_ENV) : null);
        if (!tx) throw new Error('The agent returned no vault transaction to sign.');
        await send(tx);
      }
      await acct.refetch();
    });

  const deposit = () =>
    run('Depositing…', async () => {
      const units = cashUnits(Number(amount), cash.decimals);
      if (units <= 0n) throw new Error('Enter an amount above zero.');
      await send(depositTx(chain, vault!, units));
      await bal.refetch();
    });

  const buy = () =>
    run('Buying…', async () => {
      setResult(null);
      const auth = await sign('intent');
      const res = await buyApi.intent(owner, { asset: p.asset, notionalUsd: p.notionalUsd, auth });
      const copy = resultCopy(res.execution, chain);
      const used = usedRoute(res);
      const usedLine = used ? [`Agent routed via ${used.venue ? `${used.venue} · ` : ''}${used.chain}`] : [];
      setResult({
        copy: { ...copy, lines: [...usedLine, ...copy.lines, ...notExecutedReasons(res)] },
        decision: res.decision,
      });
    });

  const shortfall = bal.data !== undefined && bal.data < need ? need - bal.data : 0n;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Buy ${p.notionalUsd} of {p.asset} from your own vault. Best quote: {p.venue} · {getChain(p.winner).name}; the agent re-ranks with your vault's real cash.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm" role="radiogroup" aria-label="Pay from">
        <span className="text-muted">Pay from</span>
        {PAY_CHAINS.map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={k === chain}
            disabled={!!busy}
            onClick={() => {
              setPicked(k);
              setResult(null);
            }}
            className={`border px-2 py-0.5 text-xs ${k === chain ? 'border-ink bg-accent text-ink' : 'border-rule text-muted hover:text-ink'}`}
          >
            {getChain(k).name} · {getChain(k).cash!.symbol}
            {balances[k] ? ` (${formatCash(balances[k]!, getChain(k).cash!.decimals, '').trim()})` : ''}
          </button>
        ))}
      </div>
      <Stepper steps={steps} />
      {acct.isLoading && <p className="text-sm text-muted">Loading your account…</p>}
      {acct.error && <ErrorText>{(acct.error as Error).message}</ErrorText>}
      {acct.data && !vault && (
        <ErrorText>The agent has no vault factory configured, so no vault can be opened.</ErrorText>
      )}

      {steps.vault === 'active' && vault !== null && (
        <div className="space-y-2">
          <OnboardNameInput value={handle} onChange={setHandle} disabled={!!busy} />
          <button
            className={BTN}
            disabled={!!busy || (!!handle && !isAgentHandle(handle))}
            onClick={createVault}
          >
            {busy ?? 'Create my vault (one-time, ~$0.10 gas)'}
          </button>
        </div>
      )}
      {ens && <OnboardEnsResult ens={ens} />}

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
