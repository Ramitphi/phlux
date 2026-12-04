export function DemoBadge({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span
      className="rounded border border-warn/40 bg-warn/10 px-2 py-0.5 text-xs font-medium text-warn"
      title="Agent API unreachable — showing mock data"
    >
      demo data
    </span>
  );
}
