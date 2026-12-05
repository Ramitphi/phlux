'use client';

// One-click Buy (WP-44, agent WP-43): ONE button, ONE wallet signature. If the vault on Base is
// short of cash the wallet signs a USDC permit (spender = the agent, value = shortfall); otherwise an
// OwnerAuth `intent`. Then POST /v1/buy: the agent creates the vault, names it, funds it and trades.
// The user's wallet only signs; this component never holds a key or broadcasts.
import { useState } from 'react';
import { getAddress, isAddress, parseAbi } from 'viem';
import {
  useAccount,
  useConnect,
  usePublicClient,
  useSignMessage,
  useSignTypedData,
  useSwitchChain,
} from 'wagmi';
import { getChain, type ChainKey } from '@phlux/config';
import { buyApi, cashUnits, ownerAuthMessage, randomNonce } from '@/lib/buy';
import {
  BUY_CHAIN,
  buildBuyBody,
  buyStepRows,
  isAgentHandle,
  permitDeadline,
  permitPayload,
  permitTypedData,
  rowIcon,
  shortfall,
  type StepRow,
} from '@/lib/one-click';
import { PARENT_ENS } from '@/lib/ens';

const BTN =
  'w-full border border-line bg-accent px-4 py-2 font-semibold text-ink disabled:opacity-40';
const ROW_TONE = { ok: 'text-accent-ink', neutral: 'text-muted', bad: 'text-reject' };
const USDC_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function nonces(address) view returns (uint256)',
  'function name() view returns (string)',
  'function version() view returns (string)',
]);
// Fallback only, if GET /v1/accounts does not return `agent` yet.
const AGENT_ENV = process.env.NEXT_PUBLIC_PHLUX_AGENT_ADDRESS ?? '';

const walletErr = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string };
  return x.shortMessage ?? x.message ?? String(e);
};

export function BuyPanel(p: {
  winner: ChainKey;
  asset: string;
  notionalUsd: number;
  venue: string;
}) {
  const { address, chainId: walletChain, isConnected } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { switchChainAsync } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const { signTypedDataAsync } = useSignTypedData();
  const cfg = getChain(BUY_CHAIN);
  const pub = usePublicClient({ chainId: cfg.chainId! });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [rows, setRows] = useState<StepRow[] | null>(null);
  const badHandle = !!handle && !isAgentHandle(handle);

  if (!isConnected || !address) {
    const c = connectors[0];
    return (
      <button
        className={BTN}
        disabled={!c || connecting}
        onClick={() => c && connect({ connector: c })}
      >
        Connect wallet to buy
      </button>
    );
  }
  const owner = getAddress(address);

  async function buy() {
    setErr(null);
    setRows(null);
    try {
      if (!pub) throw new Error(`No ${cfg.name} RPC configured.`);
      setBusy('Checking your vault…');
      const acct = await buyApi.account(owner);
      const usdc = getAddress(cfg.cash!.address);
      const need = cashUnits(p.notionalUsd, cfg.cash!.decimals);
      const balance = acct.vault
        ? await pub.readContract({
            address: usdc,
            abi: USDC_ABI,
            functionName: 'balanceOf',
            args: [acct.vault],
          })
        : 0n;
      const short = shortfall(balance, need);
      let body;
      if (short > 0n) {
        const agent = acct.agent ?? (isAddress(AGENT_ENV) ? AGENT_ENV : null);
        if (!agent) throw new Error('The agent did not say which address may move your USDC.');
        const [nonce, name, version] = await Promise.all([
          pub.readContract({ address: usdc, abi: USDC_ABI, functionName: 'nonces', args: [owner] }),
          pub.readContract({ address: usdc, abi: USDC_ABI, functionName: 'name' }),
          pub.readContract({ address: usdc, abi: USDC_ABI, functionName: 'version' }),
        ]);
        const td = permitTypedData({
          owner,
          spender: getAddress(agent),
          value: short,
          nonce,
          deadline: permitDeadline(Date.now()),
          name,
          version,
        });
        // Wallets refuse typed data whose domain chainId differs from the active chain.
        if (walletChain !== cfg.chainId) await switchChainAsync({ chainId: cfg.chainId! });
        setBusy('Sign once in your wallet (USDC permit)…');
        const signature = await signTypedDataAsync(td);
        body = buildBuyBody({ ...p, handle, permit: permitPayload(td, signature) });
      } else {
        setBusy('Sign once in your wallet…');
        const message = ownerAuthMessage({
          action: 'intent',
          owner,
          timestamp: new Date().toISOString(),
          nonce: randomNonce(),
        });
        const auth = { owner, message, signature: await signMessageAsync({ message }) };
        body = buildBuyBody({ ...p, handle, auth });
      }
      setBusy('The agent is setting up and buying…');
      const res = await buyApi.buy(body);
      const shortUsd = Number(short) / 10 ** cfg.cash!.decimals;
      setRows(buyStepRows(res, p.notionalUsd, shortUsd || undefined));
    } catch (e) {
      setErr(walletErr(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Best quote: {p.venue} · {getChain(p.winner).name}. One signature: the agent sets up your
        vault on {cfg.name}, moves in any missing {cfg.cash!.symbol}, and buys.
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">Name your agent (optional)</summary>
        <div className="mt-2 flex items-center border border-line bg-bg font-mono text-sm focus-within:border-muted">
          <input
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase().trim())}
            placeholder="alice"
            disabled={!!busy}
            className="w-full bg-transparent px-3 py-2 outline-none disabled:opacity-50"
          />
          <span className="pr-3 text-muted">.{PARENT_ENS}</span>
        </div>
        {badHandle && (
          <p className="mt-1 text-xs text-warn">3–32 characters: a–z, 0–9 and hyphens.</p>
        )}
      </details>
      <button className={BTN} disabled={!!busy || badHandle} onClick={buy}>
        {busy ?? `Buy $${p.notionalUsd} of ${p.asset}`}
      </button>
      {err && (
        <p role="alert" className="border border-reject/40 bg-reject/10 p-3 text-sm text-reject">
          {err}
        </p>
      )}
      {rows && (
        <ul role="status" className="space-y-2 border border-line p-3 text-sm">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-start justify-between gap-3">
                <span className={ROW_TONE[r.tone]}>
                  {rowIcon(r.tone)} {r.title}
                </span>
                {r.link && (
                  <a
                    href={r.link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-xs text-brand hover:underline"
                  >
                    {r.link.label} ↗
                  </a>
                )}
              </div>
              {r.notes.map((n) => (
                <p key={n} className="break-words pl-4 text-xs text-muted">
                  {n}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
