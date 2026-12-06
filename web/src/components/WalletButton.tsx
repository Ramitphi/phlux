'use client';

import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { WEB_CHAINS } from '@/lib/wagmi';

export function shortAddr(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function WalletButton() {
  const { address, isConnected, chain } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();

  // Connected on a chain Phlux doesn't use (e.g. Ethereum mainnet): offer a one-click switch to Base.
  if (isConnected && address && !chain) {
    const target = WEB_CHAINS[0];
    return (
      <button
        onClick={() => switchChain({ chainId: target.id })}
        disabled={switching}
        className="rounded-md border border-line bg-accent px-3 py-1.5 font-mono text-sm font-semibold text-ink disabled:opacity-50"
        title={`Phlux vaults live on ${WEB_CHAINS.map((c) => c.name).join(', ')}`}
      >
        {switching ? 'Switching…' : `Switch to ${target.name}`} · {shortAddr(address)}
      </button>
    );
  }

  if (isConnected && address) {
    return (
      <button
        onClick={() => disconnect()}
        className="rounded-md border border-line px-3 py-1.5 font-mono text-sm hover:border-muted"
        title="Disconnect"
      >
        <span className="text-muted">{chain?.name} · </span>
        {shortAddr(address)}
      </button>
    );
  }
  // wagmi's EIP-6963 discovery adds each installed wallet (e.g. MetaMask) next to the generic
  // injected() connector, so show one "Connect wallet" button: prefer a discovered wallet, else generic.
  const injectedConns = connectors.filter((c) => c.type === 'injected');
  const primaryInjected = injectedConns.find((c) => c.id !== 'injected') ?? injectedConns[0];
  const shown = connectors.filter((c) => c.type !== 'injected' || c === primaryInjected);

  return (
    <div className="flex gap-2">
      {shown.map((c) => (
        <button
          key={c.uid}
          disabled={isPending}
          onClick={() => connect({ connector: c })}
          className="rounded-md border border-line bg-accent font-semibold px-3 py-1.5 text-sm text-ink disabled:opacity-50"
        >
          {c.type === 'injected' ? 'Connect wallet' : c.name}
        </button>
      ))}
    </div>
  );
}
