/**
 * Microphone level as a row of rising bars.
 *
 * `level` is 0..1 (see meterLevel in lib/micMonitor.js). `alert` turns the lit
 * bars red - used while speech is being flagged, so the meter itself shows the
 * candidate what tripped the warning. `variant="dark"` is for dark surfaces.
 */
export default function MicMeter({
  level = 0,
  active = true,
  alert = false,
  bars = 14,
  size = 'md',
  variant = 'light',
  className = '',
}) {
  const clamped = Math.max(0, Math.min(1, Number(level) || 0));
  const lit = active ? Math.round(clamped * bars) : 0;
  const off = variant === 'dark' ? 'bg-white/15' : 'bg-ink-100';
  const height = size === 'sm' ? 'h-3' : size === 'lg' ? 'h-8' : 'h-5';

  return (
    <div
      className={`flex items-end gap-[2px] ${height} ${className}`}
      role="meter"
      aria-label="Microphone level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
    >
      {Array.from({ length: bars }, (_, i) => {
        const on = i < lit;
        const color = !on
          ? off
          : alert
            ? 'bg-fail-500'
            : i >= bars * 0.8
              ? 'bg-warn-500'
              : 'bg-pass-500';
        return (
          <span
            key={i}
            className={`min-w-[2px] flex-1 rounded-[1px] transition-colors duration-75 ${color}`}
            style={{ height: `${30 + (i / Math.max(1, bars - 1)) * 70}%` }}
          />
        );
      })}
    </div>
  );
}
