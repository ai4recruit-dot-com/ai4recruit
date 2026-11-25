export default function ProgressBar({ current, total, label }) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  return (
    <div className="space-y-1">
      {label && (
        <div className="flex justify-between text-xs text-ink-500">
          <span>{label}</span>
          <span>{current}/{total}</span>
        </div>
      )}
      <div className="h-2 bg-ink-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-cobalt-600 rounded-full transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
