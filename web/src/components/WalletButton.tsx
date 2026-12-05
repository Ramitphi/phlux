'use client';

import { useAccount, useConnect, useDisconnect } from 'wagmi';

export function shortAddr(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function WalletButton() {
  const { address, isConnected, chain } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected && address) {
    return (
      <button
        onClick={() => disconnect()}
        className="rounded-md border border-line px-3 py-1.5 font-mono text-sm hover:border-muted"
        title="Disconnect"
      >
        <span className="text-muted">{chain?.name ?? 'Unsupported'} · </span>
        {shortAddr(address)}
      </button>
    );
  }
  return (
    <div className="flex gap-2">
      {connectors.map((c) => (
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
