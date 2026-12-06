'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { WalletButton } from '@/components/WalletButton';
import { VaultWithdraw } from '@/components/VaultWithdraw';
import { VaultActivity } from './VaultActivity';
import {
  HEDERA_ACCOUNT_KEY,
  fetchPortfolio,
  formatAmount,
  formatUsd,
  groupByChain,
  isHederaAccountId,
  portfolioPath,
} from '@/lib/portfolio';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;

function readStored(): string {
  try {
    return localStorage.getItem(HEDERA_ACCOUNT_KEY) ?? '';
  } catch {
    return '';
  }
}

export default function PortfolioPage() {
  const { address } = useAccount();
  const [hedera, setHedera] = useState('');
  useEffect(() => setHedera(readStored()), []);

  function saveHedera(v: string) {
    setHedera(v);
    try {
      if (v === '' || isHederaAccountId(v)) localStorage.setItem(HEDERA_ACCOUNT_KEY, v.trim());
    } catch {
      /* storage unavailable: keep in memory only */
    }
  }

  // Debounce typing so each keystroke of a valid id doesn't hit the API.
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(hedera), 400);
    return () => clearTimeout(t);
  }, [hedera]);

  const q = { evm: address, hedera: debounced };
  const path = portfolioPath(q);
  const { data, error, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: ['ui-portfolio', path],
    queryFn: () => fetchPortfolio(API, q),
    enabled: path != null,
    retry: 1,
  });
  const groups = data ? groupByChain(data) : [];
  const errorsByChain = new Map(data?.errors.map((e) => [e.chain, e.error]));

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Portfolio</h1>
          <p className="mt-1 text-sm text-muted">Live balances across every chain the Phlux agent trades your vault on.</p>
        </div>
        {path && (
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="border border-line px-3 py-1.5 text-sm bg-panel hover:bg-accent disabled:opacity-50"
          >
            {isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </div>

      <div className="grid gap-3 border border-line bg-panel p-4 text-sm sm:grid-cols-2">
        <div>
          <div className="mb-1 text-muted">EVM wallet</div>
          {address ? <div className="truncate font-mono">{address}</div> : <WalletButton />}
        </div>
        <label className="block">
          <div className="mb-1 text-muted">Hedera account (optional)</div>
          <input
            value={hedera}
            onChange={(e) => saveHedera(e.target.value.trim())}
            placeholder="0.0.12345"
            className="w-full border border-line bg-panel px-3 py-1.5 font-mono outline-none focus:border-brand"
          />
          {hedera && !isHederaAccountId(hedera) && (
            <span className="mt-1 block text-xs text-warn">Expected the form 0.0.12345</span>
          )}
        </label>
      </div>

      {!path ? (
        <p className="border border-dashed border-line p-8 text-center text-muted">
          Connect a wallet or enter a Hedera account id to see your holdings.
        </p>
      ) : error ? (
        <p className="border border-reject bg-reject/10 p-4 text-sm text-reject">
          Could not load portfolio: {error.message}
        </p>
      ) : !data ? (
        <p className="text-sm text-muted">Loading balances…</p>
      ) : (
        <>
          <div className="border border-line bg-panel p-5">
            <div className="text-sm text-muted">Total value</div>
            <div className="mt-1 font-mono text-3xl">{formatUsd(data.totalUsd)}</div>
            <div className="mt-1 text-xs text-muted">
              Priced {new Date(data.pricedAt || dataUpdatedAt).toLocaleString()}
            </div>
          </div>
          {groups.length === 0 && <p className="text-sm text-muted">No holdings found.</p>}
          {groups.map((g) => (
            <div key={g.chain} className="border border-line bg-panel">
              <div className="flex items-center justify-between border-b border-line px-4 py-2">
                <h2 className="font-medium capitalize">{g.chain}</h2>
                <span className="font-mono text-sm text-muted">{formatUsd(g.subtotalUsd)}</span>
              </div>
              {errorsByChain.has(g.chain) && (
                <p className="border-b border-rule px-4 py-2 text-xs text-reject">
                  {errorsByChain.get(g.chain)}
                </p>
              )}
              <ul className="divide-y divide-rule text-sm">
                {g.holdings.map((h) => (
                  <li key={`${h.token}-${h.symbol}`} className="flex items-center gap-3 px-4 py-2">
                    <a href={h.explorerUrl} target="_blank" rel="noreferrer" className="font-mono hover:text-brand">
                      {h.symbol}
                    </a>
                    <span className="border border-line px-1.5 py-0.5 text-xs text-muted">{h.kind}</span>
                    <span className="ml-auto font-mono text-muted">{formatAmount(h.amount)}</span>
                    <span className="w-28 text-right font-mono">{formatUsd(h.valueUsd)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}

      {address && <VaultWithdraw owner={address} />}
      {address && <VaultActivity owner={address} />}
    </section>
  );
}
