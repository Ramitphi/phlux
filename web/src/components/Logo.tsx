/** Phlux wordmark: three "flux" bars (the middle, lime one is the best price) + name. */
export function Logo() {
  return (
    <span className="flex items-center gap-2 text-ink">
      <svg width="24" height="24" viewBox="0 0 44 44" aria-hidden="true">
        <rect x="2" y="6" width="26" height="8" fill="#5b45d6" />
        <rect x="2" y="18" width="40" height="8" fill="#7fa31a" />
        <rect x="2" y="30" width="18" height="8" fill="#5b45d6" />
      </svg>
      <span className="text-xl font-bold tracking-tight">phlux</span>
    </span>
  );
}
