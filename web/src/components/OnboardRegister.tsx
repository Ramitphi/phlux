'use client';

// "Register <handle>.phluxtrade.eth for real" (WP-44): OwnerAuth `register` → POST /v1/agents
// dryRun:false. The agent's operator key sends the ENS tx; the user's wallet only signs a message.
import { useState } from 'react';
import { useSignMessage } from 'wagmi';
import { getAddress, type Address } from 'viem';
import { ensFor } from '@/lib/ens';
import { ensAppLink } from '@/lib/onboard';
import {
  buildRegisterBody,
  registerAgent,
  registerAuthMessage,
  registerStep,
  registerTxLink,
  type RegisterResult,
} from '@/lib/onboard-live';

const LABEL = {
  signing: 'Sign in your wallet…',
  sending: 'Registering on Ethereum…',
} as const;

export function OnboardRegister(p: {
  api: string;
  handle: string;
  owner: Address;
  vault: Address | null;
  hederaAccountId?: string;
  liveOn: boolean;
  previewed: boolean;
}) {
  const { signMessageAsync } = useSignMessage();
  const [phase, setPhase] = useState<'idle' | 'signing' | 'sending'>('idle');
  const [result, setResult] = useState<RegisterResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const step = registerStep({ liveOn: p.liveOn, previewed: p.previewed, phase, result, error });
  const name = ensFor(p.handle);

  async function register() {
    setError(null);
    try {
      const owner = getAddress(p.owner);
      setPhase('signing');
      const message = registerAuthMessage(owner, new Date().toISOString());
      const auth = { owner, message, signature: await signMessageAsync({ message }) };
      setPhase('sending');
      const body = buildRegisterBody({ ...p, owner, auth });
      setResult(await registerAgent(p.api, body));
    } catch (e) {
      const x = e as { shortMessage?: string; message?: string };
      setError(x.shortMessage ?? x.message ?? String(e));
    } finally {
      setPhase('idle');
    }
  }

  if (step === 'done' && result)
    return (
      <div className="space-y-2 border border-line bg-accent/20 p-3 text-xs">
        <p className="font-medium text-accent-ink">{result.name || name} is registered.</p>
        <div className="flex flex-wrap gap-4">
          <a
            href={registerTxLink(result)}
            target="_blank"
            rel="noreferrer"
            className="text-brand hover:underline"
          >
            Transaction on Etherscan ↗
          </a>
          <a
            href={result.ensUrl || ensAppLink(result.name || name)}
            target="_blank"
            rel="noreferrer"
            className="text-brand hover:underline"
          >
            Open in app.ens.domains ↗
          </a>
        </div>
      </div>
    );
  if (step === 'hidden') return null;

  return (
    <div className="space-y-2">
      {!p.vault && (
        <p className="text-xs text-warn">
          No vault yet: the vault chains will point at your wallet. Create the vault first to point
          them at it.
        </p>
      )}
      <button
        onClick={register}
        disabled={step === 'signing' || step === 'sending'}
        className="w-full border border-line bg-brand py-2 font-semibold text-bg disabled:opacity-40"
      >
        {step === 'signing' || step === 'sending' ? LABEL[step] : `Register ${name} for real`}
      </button>
      {error && <p className="text-xs text-reject">{error}</p>}
    </div>
  );
}
