'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getAddress, type Address, type Hex } from 'viem';
import { useAccount, usePublicClient, useReadContract, useSwitchChain, useWriteContract } from 'wagmi';
import { getChain } from '@phlux/config';
import { buyApi } from '@/lib/buy';
import { BUY_CHAIN } from '@/lib/one-click';
import { fetchPortfolio, formatAmount, formatUsd, type UiHolding } from '@/lib/portfolio';
import {
  ERC20_BALANCE_ABI,
  VAULT_WITHDRAW_ABI,
  deployedVault,
  isVaultOwner,
  txUrl,
  withdrawError,
  withdrawableHoldings,
} from '@/lib/withdraw';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;
const CHAIN = getChain(BUY_CHAIN);

/** The connected owner's vault balances on Base, each with a "Withdraw to my wallet" button. */
export function VaultWithdraw({ owner }: { owner: Address }) {
  const { chainId: walletChain } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const pub = usePublicClient({ chainId: CHAIN.chainId! });
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ symbol: string; hash?: Hex; error?: string } | null>(null);

  const account = useQuery({
    queryKey: ['withdraw-account', owner],
    queryFn: () => buyApi.account(owner),
    enabled: !!API,
    retry: 1,
  });
  const vault = deployedVault(account.data, BUY_CHAIN) as Address | null;
  const onchainOwner = useReadContract({
    address: vault ?? undefined,
    abi: VAULT_WITHDRAW_ABI,
    functionName: 'owner',
    chainId: CHAIN.chainId!,
    query: { enabled: !!vault },
  });
  const balances = useQuery({
    queryKey: ['vault-balances', vault],
    queryFn: () => fetchPortfolio(API, { evm: vault! }),
    enabled: !!vault,
    retry: 1,
  });

  if (!vault || !isVaultOwner(onchainOwner.data as string | undefined, owner)) return null;
  const rows = withdrawableHoldings(balances.data?.holdings ?? [], BUY_CHAIN);

  async function withdraw(h: UiHolding) {
    setResult(null);
    setBusy(h.token);
    try {
      if (!pub) throw new Error(`No ${CHAIN.name} RPC configured.`);
      const token = getAddress(h.token);
      // Exact raw balance at click time, so "full balance" never leaves dust or overdraws.
      const amount = await pub.readContract({
        address: token,
        abi: ERC20_BALANCE_ABI,
        functionName: 'balanceOf',
        args: [vault!],
      });
      if (amount === 0n) throw new Error(`The vault holds no ${h.symbol}.`);
      if (walletChain !== CHAIN.chainId) await switchChainAsync({ chainId: CHAIN.chainId! });
      const hash = await writeContractAsync({
        address: vault!,
        abi: VAULT_WITHDRAW_ABI,
        functionName: 'withdraw',
        args: [token, amount],
        chainId: CHAIN.chainId!,
      });
      setResult({ symbol: h.symbol, hash });
      await pub.waitForTransactionReceipt({ hash }).catch(() => null);
      void balances.refetch();
    } catch (e) {
      setResult({ symbol: h.symbol, error: withdrawError(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 className="font-medium">Your vault on {CHAIN.name}</h2>
        <span className="font-mono text-xs text-muted">{vault}</span>
      </div>
      {balances.error ? (
        <p className="px-4 py-3 text-sm text-reject">
          Could not load vault balances: {balances.error.message}
        </p>
      ) : !balances.data ? (
        <p className="px-4 py-3 text-sm text-muted">Loading vault balances…</p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">The vault is empty: nothing to withdraw.</p>
      ) : (
        <ul className="divide-y divide-rule text-sm">
          {rows.map((h) => (
            <li key={h.token} className="flex flex-wrap items-center gap-3 px-4 py-2">
              <span className="font-mono">{h.symbol}</span>
              <span className="border border-line px-1.5 py-0.5 text-xs text-muted">{h.kind}</span>
              <span className="ml-auto font-mono text-muted">{formatAmount(h.amount)}</span>
              <span className="w-24 text-right font-mono">{formatUsd(h.valueUsd)}</span>
              <button
                onClick={() => withdraw(h)}
                disabled={busy != null}
                className="border border-ink bg-accent px-3 py-1 text-xs text-ink disabled:opacity-50"
              >
                {busy === h.token ? 'Confirm in wallet…' : 'Withdraw to my wallet'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {result && (
        <p className={`border-t border-rule px-4 py-2 text-xs ${result.error ? 'text-reject' : ''}`}>
          {result.error ? (
            result.error
          ) : (
            <>
              Withdrawal of all {result.symbol} sent.{' '}
              <a
                href={txUrl(CHAIN.explorerUrl, result.hash!)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-brand hover:underline"
              >
                View transaction ↗
              </a>
            </>
          )}
        </p>
      )}
      <p className="border-t border-rule px-4 py-2 text-xs text-muted">
        Only your wallet can withdraw. The full balance goes to {owner.slice(0, 6)}…{owner.slice(-4)}.
      </p>
    </div>
  );
}
