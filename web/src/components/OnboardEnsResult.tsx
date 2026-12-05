'use client';

// Agent-name pieces shared by BuyPanel's Vault step and the Onboard page (WP-44).
import { PARENT_ENS } from '@/lib/ens';
import { ensResultCopy, isAgentHandle, type EnsResult } from '@/lib/buy';

const TONE = {
  ok: 'border-line bg-accent/20 text-accent-ink',
  warn: 'border-warn bg-warn/10 text-warn',
  bad: 'border-reject bg-reject/10 text-reject',
};

/** "Your agent name: [____].phluxtrade.eth" (optional; validated like the agent's openBody). */
export function OnboardNameInput(p: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs text-muted">Your agent name (optional)</label>
      <div className="flex items-center border border-line bg-bg font-mono text-sm focus-within:border-muted">
        <input
          value={p.value}
          onChange={(e) => p.onChange(e.target.value.toLowerCase().trim())}
          placeholder="alice"
          disabled={p.disabled}
          className="w-full bg-transparent px-3 py-2 outline-none disabled:opacity-50"
        />
        <span className="pr-3 text-muted">.{PARENT_ENS}</span>
      </div>
      {p.value && !isAgentHandle(p.value) && (
        <p className="mt-1 text-xs text-warn">3–32 characters: a–z, 0–9 and hyphens.</p>
      )}
    </div>
  );
}

export function OnboardEnsResult({ ens }: { ens: EnsResult }) {
  const c = ensResultCopy(ens);
  return (
    <div role="status" className={`space-y-1 border p-3 text-xs ${TONE[c.tone]}`}>
      <p className="font-medium">{c.title}</p>
      {c.line && <p>{c.line}</p>}
      {c.links.length > 0 && (
        <div className="flex flex-wrap gap-4">
          {c.links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              target="_blank"
              rel="noreferrer"
              className="text-brand hover:underline"
            >
              {l.label} ↗
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
