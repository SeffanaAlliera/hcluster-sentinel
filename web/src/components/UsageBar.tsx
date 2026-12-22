export function UsageBar({ percent, label }: { percent: number | null; label: string }) {
  const v = percent == null ? 0 : Math.max(0, Math.min(100, percent));
  const color = v >= 90 ? 'bg-rose-500' : v >= 75 ? 'bg-amber-400' : 'bg-sky-500';
  return (
    <div className="h-1.5 rounded-full bg-ink-700" role="progressbar" aria-label={label} aria-valuenow={percent ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${v}%` }} />
    </div>
  );
}
