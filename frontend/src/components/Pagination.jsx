/**
 * Pagination control.
 *
 * Renders the range the server actually returned rather than recomputing it —
 * the API clamps an out-of-range page to the last one, so a client that derived
 * "Showing 181–200" from its own requested page number would disagree with the
 * rows on screen.
 */

const PAGE_SIZES = [10, 20, 50, 100];

/**
 * Page numbers with gaps: 1 … 4 5 [6] 7 8 … 20.
 *
 * Always shows the first and last page, plus a window around the current one,
 * so the total is visible at a glance and the ends stay one click away however
 * long the list is.
 */
function pageWindow(current, total, span = 1) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages = new Set([1, total, current]);
  for (let i = 1; i <= span; i++) {
    if (current - i > 1) pages.add(current - i);
    if (current + i < total) pages.add(current + i);
  }

  const sorted = [...pages].sort((a, b) => a - b);
  const out = [];
  let previous = 0;
  for (const page of sorted) {
    // A gap of exactly one is filled rather than replaced by an ellipsis that
    // takes the same space and tells you less.
    if (page - previous === 2) out.push(previous + 1);
    else if (page - previous > 2) out.push({ gap: true, key: `gap-${page}` });
    out.push(page);
    previous = page;
  }
  return out;
}

export default function Pagination({
  pagination,
  onPageChange,
  onPageSizeChange,
  label = 'results',
  busy = false,
}) {
  if (!pagination) return null;

  const { page, pageSize, total, totalPages, hasPrev, hasNext, from, to } = pagination;

  if (total === 0) return null;

  const go = (next) => {
    if (busy || next === page || next < 1 || next > totalPages) return;
    onPageChange(next);
  };

  const arrow = 'px-2.5 py-1.5 rounded-lg border border-ink-200 text-ink-600 hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors';

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-4 py-3 border-t border-ink-200 bg-ink-50/60">
      {/* Range — reads as a sentence, not three numbers stuck together */}
      <p className="text-xs text-ink-500 order-2 sm:order-1 tabular-nums">
        Showing <span className="font-semibold text-ink-700">{from.toLocaleString()}</span>–
        <span className="font-semibold text-ink-700">{to.toLocaleString()}</span> of{' '}
        <span className="font-semibold text-ink-700">{total.toLocaleString()}</span> {label}
      </p>

      <div className="flex items-center gap-3 order-1 sm:order-2">
        {onPageSizeChange && (
          <label className="hidden md:flex items-center gap-1.5 text-xs text-ink-500">
            Rows
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              disabled={busy}
              className="bg-white border border-ink-200 rounded-lg px-2 py-1 text-xs text-ink-700 focus:outline-none focus:border-cobalt-500 disabled:opacity-50"
            >
              {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        )}

        <nav className="flex items-center gap-1" aria-label="Pagination">
          <button onClick={() => go(1)} disabled={!hasPrev || busy} className={arrow} title="First page" aria-label="First page">«</button>
          <button onClick={() => go(page - 1)} disabled={!hasPrev || busy} className={arrow} title="Previous page" aria-label="Previous page">‹</button>

          <div className="flex items-center gap-1 mx-1">
            {pageWindow(page, totalPages).map((entry) =>
              typeof entry === 'object' ? (
                <span key={entry.key} className="px-1.5 text-ink-400 select-none">…</span>
              ) : (
                <button
                  key={entry}
                  onClick={() => go(entry)}
                  disabled={busy}
                  aria-current={entry === page ? 'page' : undefined}
                  className={`min-w-[2rem] px-2 py-1.5 rounded-lg text-xs font-medium tabular-nums transition-colors disabled:cursor-not-allowed ${
                    entry === page
                      ? 'bg-cobalt-600 text-white'
                      : 'text-ink-600 hover:bg-ink-100'
                  }`}
                >
                  {entry}
                </button>
              )
            )}
          </div>

          <button onClick={() => go(page + 1)} disabled={!hasNext || busy} className={arrow} title="Next page" aria-label="Next page">›</button>
          <button onClick={() => go(totalPages)} disabled={!hasNext || busy} className={arrow} title="Last page" aria-label="Last page">»</button>
        </nav>
      </div>
    </div>
  );
}
