'use client';

// One-click Buy (WP-44, agent WP-43; WP-53): ONE button, ONE wallet signature. If the vault on Base
// is short of cash the wallet signs an EIP-3009 transfer of the shortfall FROM the owner TO their own
// vault (no spender, no allowance); otherwise an OwnerAuth `intent`. Then POST /v1/buy: the agent
// creates the vault, names it, submits the signed transfer and trades.
// The user's wallet only signs; this component never holds a key or broadcasts.
import Link from 'next/link';
import { useState } from 'react';
import { getAddress, parseAbi } from 'viem';
import {
  useAccount,
  useConnect,
  usePublicClient,
  useSignMessage,
  useSignTypedData,
  useSwitchChain,
} from 'wagmi';
import { getChain, type ChainKey } from '@phlux/config';
import {
  authNonce,
  authorizationPayload,
  buyApi,
  cashUnits,
  fundingValue,
  ownerAuthMessage,
  randomNonce,
  shortAddr,
  transferAuthTypedData,
} from '@/lib/buy';
import { BUY_CHAIN, buildBuyBody, buyStepRows, rowIcon, type StepRow } from '@/lib/one-click';
import { ProfileHandleField, saveHandle, useAgentHandle } from './ProfileHandleField';

const BTN =
  'w-full border border-line bg-accent px-4 py-2 font-semibold text-ink disabled:opacity-40';
const ROW_TONE = { ok: 'text-accent-ink', neutral: 'text-muted', bad: 'text-reject' };
const USDC_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);
const usdFmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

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
  const [rows, setRows] = useState<StepRow[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const h = useAgentHandle(address);
  const handle = h.handle;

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
      const short = fundingValue(need, balance);
      const shortUsd = Number(short) / 10 ** cfg.cash!.decimals;
      let body;
      if (short > 0n) {
        if (!acct.vault) throw new Error('The agent did not return your vault address.');
        const vault = getAddress(acct.vault);
        const td = transferAuthTypedData({
          from: owner,
          to: vault,
          value: short,
          nowMs: Date.now(),
          nonce: authNonce(),
        });
        // Wallets refuse typed data whose domain chainId differs from the active chain.
        if (walletChain !== cfg.chainId) await switchChainAsync({ chainId: cfg.chainId! });
        setNote(
          `Sign to move $${usdFmt(shortUsd)} ${cfg.cash!.symbol} into your Phlux vault ${shortAddr(vault)}, a contract only you control. No spending permission is granted; the agent just delivers your signed transfer.`,
        );
        setBusy('Sign once in your wallet…');
        const signature = await signTypedDataAsync(td);
        body = {
          ...buildBuyBody({ ...p, handle }),
          authorization: authorizationPayload(td, signature),
        };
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
      setNote(null);
      const res = await buyApi.buy(body);
      const ensOk = res.steps.ens?.status === 'done' || res.steps.ens?.status === 'sent';
      if (ensOk) saveHandle(owner, handle);
      setRows(
        buyStepRows(res, p.notionalUsd, shortUsd || undefined).map((r) =>
          r.key === 'ens' && (ensOk || h.existing)
            ? { ...r, link: { href: `/${handle}`, label: 'Agent profile' } }
            : r.key === 'fund' && r.tone === 'ok'
              ? {
                  ...r,
                  title: `Moved $${usdFmt(shortUsd || p.notionalUsd)} ${cfg.cash!.symbol} to your vault`,
                }
              : r,
        ),
      );
    } catch (e) {
      setErr(walletErr(e));
    } finally {
      setBusy(null);
      setNote(null);
    }
  }

  return (
    <div className="space-y-3">
      <ProfileHandleField h={h} disabled={!!busy} />
      <p className="text-sm text-muted">
        Best quote: {p.venue} · {getChain(p.winner).name}. One signature: the agent sets up your
        vault on {cfg.name}, moves in any missing {cfg.cash!.symbol}, and buys.
      </p>
      {note && (
        <p role="status" className="border border-line p-3 text-sm">
          {note}
        </p>
      )}
      <button className={BTN} disabled={!!busy || !h.ok} onClick={buy}>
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
                {r.link?.href.startsWith('/') ? (
                  <Link href={r.link.href} className="shrink-0 text-xs text-brand hover:underline">
                    {r.link.label} →
                  </Link>
                ) : (
                  r.link && (
                    <a
                      href={r.link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-xs text-brand hover:underline"
                    >
                      {r.link.label} ↗
                    </a>
                  )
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
