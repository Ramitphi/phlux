'use client';

// Vault name for one-click Buy (WP-46): required, checked live against ENS via GET /v1/agents.
// A wallet that already has a name (accounts API `ens`, else the handle saved after a buy) sees it
// instead of the input.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { buyApi } from '@/lib/buy';
import { PARENT_ENS, ensFor } from '@/lib/ens';
import {
  AVAILABILITY_COPY,
  availability,
  canUseHandle,
  existingHandle,
  fetchAgent,
  handleStorageKey,
  isHandle,
  normalizeHandle,
  type Availability,
} from '@/lib/profile';

const API = process.env.NEXT_PUBLIC_AGENT_API_URL;

const readSaved = (owner: string) => {
  try {
    return localStorage.getItem(handleStorageKey(owner));
  } catch {
    return null;
  }
};

export function saveHandle(owner: string, handle: string) {
  try {
    localStorage.setItem(handleStorageKey(owner), handle);
  } catch {
    // storage blocked: the accounts API `ens` still finds it next time
  }
}

export interface AgentHandle {
  handle: string;
  /** The wallet already has this name: no input shown. */
  existing: boolean;
  state: Availability;
  ok: boolean;
  input: string;
  setInput: (s: string) => void;
}

export function useAgentHandle(owner: Address | undefined): AgentHandle {
  const [input, setInputRaw] = useState('');
  const [debounced, setDebounced] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => setSaved(owner ? readSaved(owner) : null), [owner]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(input), 300);
    return () => clearTimeout(t);
  }, [input]);

  // Same key as the account page, so the cached account is shared.
  const acct = useQuery({
    queryKey: ['phlux-account', owner],
    queryFn: () => buyApi.account(owner!),
    enabled: !!owner,
  });
  const have = existingHandle(acct.data?.ens, saved);

  const lookup = useQuery({
    queryKey: ['agent-name', debounced],
    queryFn: () => fetchAgent(API, debounced),
    enabled: !have && isHandle(debounced),
    retry: 1,
  });
  if (have)
    return { handle: have, existing: true, state: 'yours', ok: true, input, setInput: setInputRaw };

  const state = availability({
    handle: input,
    owner,
    lookup: debounced === input ? lookup.data : undefined,
    loading: lookup.isFetching,
    error: !!lookup.error,
  });
  return {
    handle: input,
    existing: false,
    state,
    ok: canUseHandle(state),
    input,
    setInput: (s) => setInputRaw(normalizeHandle(s)),
  };
}

export function ProfileHandleField({ h, disabled }: { h: AgentHandle; disabled?: boolean }) {
  if (h.existing)
    return (
      <p className="border border-line bg-bg px-3 py-2 text-sm">
        <span className="text-muted">Your vault: </span>
        <Link href={`/${h.handle}`} className="font-mono text-brand hover:underline">
          {ensFor(h.handle)} ↗
        </Link>
      </p>
    );
  const copy = AVAILABILITY_COPY[h.state];
  return (
    <div className="space-y-1">
      <label htmlFor="agent-handle" className="block text-sm font-semibold">
        Name your vault
      </label>
      <div className="flex items-center border border-line bg-bg font-mono text-sm focus-within:border-brand">
        <input
          id="agent-handle"
          value={h.input}
          onChange={(e) => h.setInput(e.target.value)}
          placeholder="alice"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className="w-full bg-transparent px-3 py-2 outline-none disabled:opacity-50"
        />
        <span className="pr-3 text-muted">.{PARENT_ENS}</span>
      </div>
      <p className="text-xs text-muted">
        Your vault&apos;s public name on ENS. The Phlux agent ({PARENT_ENS}) manages it within your
        vault&apos;s rules.
      </p>
      <p aria-live="polite" className={`text-xs ${copy.className}`}>
        {copy.text}
      </p>
    </div>
  );
}
