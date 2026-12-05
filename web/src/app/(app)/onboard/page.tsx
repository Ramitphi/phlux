'use client';

import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { useQuery } from '@tanstack/react-query';
import { OnboardRegister } from '@/components/OnboardRegister';
import { OnboardVault } from '@/components/OnboardVault';
import { WalletButton } from '@/components/WalletButton';
import { buyApi } from '@/lib/buy';
import { ensFor, isValidHandle } from '@/lib/ens';
import {
  checkAvailability,
  ensAppLink,
  explainError,
  previewAgent,
  readHederaAccount,
  recordRows,
  type Availability,
  type DryRunResult,
} from '@/lib/onboard';
import { buildVaultDryRunBody } from '@/lib/onboard-live';
import { agentApiBase, fetchUiPolicy, type UiPolicy } from '@/lib/policy';

const API = agentApiBase();

type Check =
  | { state: 'idle' | 'checking' }
  | { state: Availability }
  | { state: 'error'; msg: string };

function Step(props: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <div className=" border border-line bg-panel p-5">
      <div className="mb-3 flex items-center gap-3">
        <span
          className={`flex h-6 w-6 items-center justify-center font-mono text-xs ${props.done ? 'border border-line bg-accent text-ink' : 'border border-line text-muted'}`}
        >
          {props.done ? '✓' : props.n}
        </span>
        <h2 className="font-medium">{props.title}</h2>
      </div>
      {props.children}
    </div>
  );
}

export default function OnboardPage() {
  const { address, isConnected } = useAccount();
  const [handle, setHandle] = useState('');
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [policy, setPolicy] = useState<UiPolicy | null>(null);
  const [preview, setPreview] = useState<DryRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = isValidHandle(handle);
  // Same query key as BuyPanel, so both pages share the cached account.
  const acct = useQuery({
    queryKey: ['phlux-account', address],
    queryFn: () => buyApi.account(address!),
    enabled: !!address && !!API,
  });
  const vault = acct.data?.vault ?? null;
  const hedera = readHederaAccount(typeof window === 'undefined' ? undefined : localStorage);

  useEffect(() => {
    if (API) fetchUiPolicy(API).then(setPolicy, () => setPolicy(null));
  }, []);

  // Debounced availability check: GET /v1/agents/:name, 404 = available.
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!API || !valid) return setCheck({ state: 'idle' });
    setCheck({ state: 'checking' });
    const ctl = new AbortController();
    const t = setTimeout(() => {
      checkAvailability(API, handle, { signal: ctl.signal }).then(
        (s) => setCheck({ state: s }),
        (e) => !ctl.signal.aborted && setCheck({ state: 'error', msg: explainError(e) }),
      );
    }, 400);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [handle, valid]);

  async function runPreview() {
    if (!API || !address) return;
    setError(null);
    setBusy(true);
    try {
      setPreview(await previewAgent(API, buildVaultDryRunBody(handle, address, vault, hedera)));
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Create your agent</h1>
        <p className="mt-1 text-sm text-muted">
          One agent, one ENS name others can resolve, one vault address on every chain.
        </p>
      </div>
      {!API && (
        <p className=" border border-reject bg-reject/10 p-3 text-sm text-reject">
          NEXT_PUBLIC_AGENT_API_URL is not set, so the agent API cannot be reached.
        </p>
      )}

      <Step n={1} title="Connect your wallet" done={isConnected}>
        {isConnected ? <p className="font-mono text-sm text-muted">{address}</p> : <WalletButton />}
      </Step>

      {address && API && (
        <Step n={2} title="Your vault" done={acct.data?.deployed.base === true}>
          <OnboardVault
            owner={address}
            account={acct.data}
            loading={acct.isLoading}
            error={acct.error ? `Could not load your vault: ${acct.error.message}` : null}
            refetch={acct.refetch}
          />
        </Step>
      )}

      <Step n={3} title="Choose a handle" done={check.state === 'available'}>
        <div className="flex items-center border border-line bg-bg font-mono text-sm focus-within:border-muted">
          <input
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase().trim())}
            placeholder="alice"
            disabled={!isConnected}
            className="w-full bg-transparent px-3 py-2 outline-none disabled:opacity-50"
          />
          <span className="pr-3 text-muted">.phluxtrade.eth</span>
        </div>
        <p className="mt-2 text-xs" aria-live="polite">
          {handle && !valid && (
            <span className="text-warn">
              3–32 characters: a–z, 0–9 and hyphens (not at the ends).
            </span>
          )}
          {check.state === 'checking' && <span className="text-muted">Checking ENS…</span>}
          {check.state === 'available' && (
            <span className="text-accent-ink">{ensFor(handle)} is available</span>
          )}
          {check.state === 'taken' && <span className="text-warn">{ensFor(handle)} is taken</span>}
          {check.state === 'error' && <span className="text-reject">{check.msg}</span>}
        </p>
      </Step>

      <Step n={4} title="Preview my agent" done={!!preview}>
        <button
          onClick={runPreview}
          disabled={!address || check.state !== 'available' || busy}
          className="w-full border border-line bg-accent py-2 font-semibold text-ink disabled:opacity-40"
        >
          {busy ? 'Building preview…' : 'Preview my agent'}
        </button>
        {error && <p className="mt-2 text-xs text-reject">{error}</p>}
        {preview && address && (
          <div className="mt-4 space-y-4 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted">ENS name</span>
              <a
                href={ensAppLink(preview.name)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-accent-ink hover:underline"
              >
                {preview.name} ↗
              </a>
            </div>
            <div>
              <p className="mb-1 text-muted">Records that will be written</p>
              <table className="w-full table-fixed text-xs">
                <tbody>
                  {recordRows(preview.records).map((r) => (
                    <tr key={`${r.kind}:${r.key}`} className="border-t border-rule align-top">
                      <td className="w-2/5 py-1 pr-2 font-mono text-muted">
                        {r.kind === 'address' ? `addr (${r.key})` : r.key}
                      </td>
                      <td className="break-all py-1 font-mono">{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="space-y-1 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Resolver tx target</dt>
                <dd className="truncate font-mono">{preview.to}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Calls in multicall</dt>
                <dd className="font-mono">{preview.calls}</dd>
              </div>
            </dl>
            {policy?.live.ensRegister && API ? (
              <OnboardRegister
                api={API}
                handle={handle}
                owner={address}
                vault={vault}
                hederaAccountId={hedera}
                liveOn
                previewed
              />
            ) : (
              <p className=" border border-line p-3 text-xs text-muted">
                This is a dry run: nothing was written. Live registration is switched on by the
                operator — currently{' '}
                <strong className={policy?.live.ensRegister ? 'text-accent-ink' : 'text-warn'}>
                  {policy ? (policy.live.ensRegister ? 'ON' : 'OFF') : 'unknown'}
                </strong>
                .
              </p>
            )}
          </div>
        )}
      </Step>
    </section>
  );
}
