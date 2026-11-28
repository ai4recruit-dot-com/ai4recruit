import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { adminAPI, errorMessage } from '../../api.js';

/**
 * Money collected and new sign-ups, day by day, for a chosen date range.
 *
 * Two charts rather than one with two y-axes: rupees and head-counts have
 * unrelated scales, and lining two scales up on one plot invents a
 * correlation that is not in the data. Instead both charts share the date
 * range and the x-axis, and hovering either one moves the crosshair on both,
 * so "what happened on 27 Nov" is read straight down.
 *
 * Days are Indian calendar days (the API buckets in IST).
 */

// Chart chrome and the one series colour (validated: lightness band, chroma,
// 3:1 against the white card). The app has no dark theme, so there is none here.
const C = {
  series: '#257de0',
  wash: 'rgba(37, 125, 224, 0.10)',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  ink: '#191919',
  inkSoft: '#666666',
  surface: '#ffffff',
};

const DAY_MS = 86_400_000;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const asDate = (day) => new Date(`${day}T00:00:00Z`);
const fmtShort = (day) => asDate(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtLong = (day) => asDate(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const rupees = (paise) => `₹${Math.round((paise || 0) / 100).toLocaleString('en-IN')}`;
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

const PRESETS = [
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: 'custom', label: 'Custom' },
];

/** Clean, round tick values from 0 to just above `max`. */
function niceTicks(max, integer) {
  if (!(max > 0)) return integer ? [0, 1] : [0, 1000];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  let step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.floor(entry.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/**
 * One single-series line chart. `hover` is shared with the sibling chart so
 * the crosshairs move together.
 */
function TrendChart({ days, metric, hover, onHover, describe }) {
  const [wrapRef, width] = useWidth();
  const titleId = useId();
  const H = 240;
  // The same left margin on both charts, so a date sits at the same x on each
  // and the shared crosshair reads straight down.
  const M = { top: 22, right: 18, bottom: 30, left: 58 };
  const pw = width - M.left - M.right;
  const ph = H - M.top - M.bottom;
  const n = days.length;

  const values = days.map(metric.value);
  const max = Math.max(0, ...values);
  const ticks = niceTicks(max, !metric.money);
  const top = ticks[ticks.length - 1] || 1;
  const useCompact = metric.money && top >= 10_000;
  const tickLabel = (v) => (metric.money ? `₹${useCompact ? compact.format(v) : v.toLocaleString('en-IN')}` : v.toLocaleString('en-IN'));

  const x = (i) => M.left + (n <= 1 ? pw / 2 : (i * pw) / (n - 1));
  const y = (v) => M.top + ph - (v / top) * ph;

  const linePath = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const areaPath = n ? `${linePath} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';

  // Enough x labels to orient, never so many they collide (~76px apart).
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 76))));
  const xLabels = days.map((d, i) => i).filter(i => i % every === 0 || i === n - 1)
    .filter((i, k, arr) => k === arr.length - 1 || x(arr[k + 1]) - x(i) > 56 || i === 0);

  const peak = max > 0 ? values.indexOf(max) : -1;

  function indexAt(clientX) {
    const rect = wrapRef.current.getBoundingClientRect();
    const px = clientX - rect.left - M.left;
    return Math.min(n - 1, Math.max(0, Math.round((px / Math.max(1, pw)) * (n - 1))));
  }

  function onKeyDown(e) {
    if (!n) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const base = hover ?? n - 1;
      onHover(Math.min(n - 1, Math.max(0, base + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Home') { e.preventDefault(); onHover(0); }
    else if (e.key === 'End') { e.preventDefault(); onHover(n - 1); }
    else if (e.key === 'Escape') onHover(null);
  }

  const hv = hover !== null && hover !== undefined && hover < n ? hover : null;
  const tipLeft = hv === null ? 0 : x(hv);
  const flip = tipLeft > width - 190;

  return (
    <section className="rounded-xl border border-ink-200 bg-white p-4 sm:p-5">
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 id={titleId} className="text-sm font-semibold text-ink-900">{metric.title}</h3>
          <p className="text-xs text-ink-500">{metric.subtitle}</p>
        </div>
      </header>

      <div
        ref={wrapRef}
        className="relative select-none outline-none focus-visible:ring-2 focus-visible:ring-cobalt-300 rounded-lg"
        style={{ height: H }}
        tabIndex={0}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-desc`}
        onPointerMove={(e) => n && onHover(indexAt(e.clientX))}
        onPointerLeave={() => onHover(null)}
        onFocus={() => n && hover === null && onHover(n - 1)}
        onBlur={() => onHover(null)}
        onKeyDown={onKeyDown}
      >
        <p id={`${titleId}-desc`} className="sr-only">{describe}. Use the left and right arrow keys to read each day.</p>
        <svg width={width} height={H} role="img" aria-hidden="true" className="block">
          {/* Gridlines and y ticks: solid hairlines, recessive. */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? C.axis : C.grid} strokeWidth="1" shapeRendering="crispEdges" />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill={C.inkSoft} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {tickLabel(t)}
              </text>
            </g>
          ))}

          {xLabels.map((i) => (
            <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} fontSize="11" fill={C.inkSoft}>
              {fmtShort(days[i].date)}
            </text>
          ))}

          {n > 0 && (
            <>
              <path d={areaPath} fill={C.wash} />
              <path d={linePath} fill="none" stroke={C.series} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}

          {/* The one direct label: the busiest day. */}
          {peak >= 0 && hv === null && (
            <text
              x={Math.min(Math.max(x(peak), M.left + 24), width - M.right - 24)}
              y={y(max) - 10}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill={C.ink}
            >
              {metric.format(days[peak])}
            </text>
          )}

          {/* End dot, with a surface ring so it reads over the line. */}
          {n > 0 && hv === null && (
            <circle cx={x(n - 1)} cy={y(values[n - 1])} r="4" fill={C.series} stroke={C.surface} strokeWidth="2" />
          )}

          {hv !== null && (
            <>
              <line x1={x(hv)} x2={x(hv)} y1={M.top} y2={M.top + ph} stroke={C.axis} strokeWidth="1" shapeRendering="crispEdges" />
              <circle cx={x(hv)} cy={y(values[hv])} r="5" fill={C.series} stroke={C.surface} strokeWidth="2" />
            </>
          )}
        </svg>

        {hv !== null && (
          <div
            className="pointer-events-none absolute z-10 w-[176px] rounded-lg border border-ink-200 bg-white px-3 py-2 shadow-md"
            style={{ top: 4, left: flip ? tipLeft - 184 : tipLeft + 8 }}
          >
            <p className="text-[11px] text-ink-500">{fmtLong(days[hv].date)}</p>
            {metric.rows(days[hv]).map((row, k) => (
              <div key={k} className="mt-1 flex items-center gap-2">
                <span className="h-0.5 w-3 flex-shrink-0 rounded" style={{ background: row.key ? C.series : 'transparent' }} />
                <span className={`${k === 0 ? 'text-sm font-semibold text-ink-900' : 'text-xs font-medium text-ink-800'}`}>{row.value}</span>
                <span className="truncate text-[11px] text-ink-500">{row.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Delta({ now, before, money, span }) {
  const diff = now - before;
  if (!before && !now) return <span className="text-ink-500">No change vs previous {span} days</span>;
  if (!before) return <span className="text-pass-700">▲ New vs previous {span} days</span>;
  const pct = Math.round((diff / before) * 100);
  const up = diff > 0;
  const flat = diff === 0;
  const amount = money ? rupees(Math.abs(diff)) : Math.abs(diff).toLocaleString('en-IN');
  return (
    <span className={flat ? 'text-ink-500' : up ? 'text-pass-700' : 'text-fail-600'}>
      {flat ? '■ No change' : `${up ? '▲' : '▼'} ${amount} (${up ? '+' : '−'}${Math.abs(pct)}%)`} vs previous {span} days
    </span>
  );
}

export default function DailyTrends() {
  const today = istToday();
  const [preset, setPreset] = useState('30');
  const [range, setRange] = useState({ from: shift(today, -29), to: today });
  const [custom, setCustom] = useState({ from: shift(today, -29), to: today });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hover, setHover] = useState(null);
  const [showTable, setShowTable] = useState(false);

  const load = useCallback(async (r) => {
    setLoading(true);
    setError('');
    try {
      setData(await adminAPI.dailyStats(r.from, r.to));
    } catch (err) {
      setError(errorMessage(err, 'Could not load the daily figures.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(range); }, [load, range]);

  function pickPreset(p) {
    setPreset(p.id);
    setHover(null);
    if (p.days) setRange({ from: shift(today, -(p.days - 1)), to: today });
  }

  const customProblem = (() => {
    if (!custom.from || !custom.to) return 'Pick both dates.';
    if (custom.to < custom.from) return 'The end date must be on or after the start.';
    if (custom.to > today) return 'The end date cannot be in the future.';
    if ((Date.parse(custom.to) - Date.parse(custom.from)) / DAY_MS + 1 > 366) return 'Pick at most 366 days.';
    return '';
  })();

  const days = data?.days || [];
  const span = days.length;

  const moneyMetric = useMemo(() => ({
    title: 'Payments collected',
    subtitle: 'Paid invoices per day, in rupees',
    money: true,
    value: (d) => d.collectedPaise / 100,
    format: (d) => rupees(d.collectedPaise),
    rows: (d) => [
      { key: true, value: rupees(d.collectedPaise), label: 'collected' },
      { value: d.payments.toLocaleString('en-IN'), label: d.payments === 1 ? 'payment' : 'payments' },
      { value: d.signups.toLocaleString('en-IN'), label: d.signups === 1 ? 'new user' : 'new users' },
    ],
  }), []);

  const userMetric = useMemo(() => ({
    title: 'New users',
    subtitle: 'Recruiter sign-ups per day',
    money: false,
    value: (d) => d.signups,
    format: (d) => `${d.signups} ${d.signups === 1 ? 'user' : 'users'}`,
    rows: (d) => [
      { key: true, value: d.signups.toLocaleString('en-IN'), label: d.signups === 1 ? 'new user' : 'new users' },
      { value: rupees(d.collectedPaise), label: 'collected' },
    ],
  }), []);

  const describe = (metricName, total) =>
    `${metricName} from ${data ? fmtLong(data.from) : ''} to ${data ? fmtLong(data.to) : ''}: ${total} in total`;

  return (
    <section aria-labelledby="trends-title" className="space-y-4">
      {/* One filter row, above everything it scopes. */}
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="trends-title" className="mr-1 text-sm font-semibold text-ink-900">Trends</h2>
        <div className="inline-flex flex-wrap rounded-lg border border-ink-200 bg-white p-0.5" role="radiogroup" aria-label="Date range">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={preset === p.id}
              onClick={() => pickPreset(p)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                preset === p.id ? 'bg-ink-900 text-white' : 'text-ink-600 hover:bg-ink-50'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); if (!customProblem) { setHover(null); setRange({ ...custom }); } }}
          >
            <input type="date" aria-label="From" value={custom.from} max={today}
              onChange={(e) => setCustom(c => ({ ...c, from: e.target.value }))}
              className="rounded-lg border border-ink-200 bg-white px-2 py-1.5 text-xs text-ink-800" />
            <span className="text-xs text-ink-400">to</span>
            <input type="date" aria-label="To" value={custom.to} max={today}
              onChange={(e) => setCustom(c => ({ ...c, to: e.target.value }))}
              className="rounded-lg border border-ink-200 bg-white px-2 py-1.5 text-xs text-ink-800" />
            <button type="submit" disabled={!!customProblem}
              className="rounded-lg bg-cobalt-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
              Apply
            </button>
            {customProblem && <span className="text-xs text-fail-600">{customProblem}</span>}
          </form>
        )}

        {data && (
          <span className="text-xs text-ink-500">
            {fmtShort(data.from)} – {fmtLong(data.to)} · IST
          </span>
        )}
        <button
          type="button"
          onClick={() => setShowTable(v => !v)}
          className="ml-auto text-xs font-medium text-cobalt-700 hover:underline"
          aria-pressed={showTable}
        >
          {showTable ? 'Hide table' : 'Table view'}
        </button>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {!data && loading ? (
        <div className="grid gap-4">
          <div className="h-24 animate-pulse rounded-xl border border-ink-200 bg-white" />
          <div className="h-72 animate-pulse rounded-xl border border-ink-200 bg-white" />
        </div>
      ) : data ? (
        // Refetching keeps the previous render, dimmed - no flash, no jump.
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-ink-200 bg-white p-4">
              <p className="text-xs font-medium text-ink-500">Collected in range</p>
              <p className="mt-1 text-2xl font-semibold text-ink-900">{rupees(data.totals.collectedPaise)}</p>
              <p className="mt-1 text-xs"><Delta now={data.totals.collectedPaise} before={data.previous.collectedPaise} money span={span} /></p>
            </div>
            <div className="rounded-xl border border-ink-200 bg-white p-4">
              <p className="text-xs font-medium text-ink-500">Payments in range</p>
              <p className="mt-1 text-2xl font-semibold text-ink-900">{data.totals.payments.toLocaleString('en-IN')}</p>
              <p className="mt-1 text-xs"><Delta now={data.totals.payments} before={data.previous.payments} span={span} /></p>
            </div>
            <div className="rounded-xl border border-ink-200 bg-white p-4">
              <p className="text-xs font-medium text-ink-500">New users in range</p>
              <p className="mt-1 text-2xl font-semibold text-ink-900">{data.totals.signups.toLocaleString('en-IN')}</p>
              <p className="mt-1 text-xs"><Delta now={data.totals.signups} before={data.previous.signups} span={span} /></p>
            </div>
          </div>

          <TrendChart
            days={days}
            metric={moneyMetric}
            hover={hover}
            onHover={setHover}
            describe={describe('Payments collected', rupees(data.totals.collectedPaise))}
          />
          <TrendChart
            days={days}
            metric={userMetric}
            hover={hover}
            onHover={setHover}
            describe={describe('New users', data.totals.signups)}
          />

          {showTable && (
            <div className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
              <table className="min-w-full text-sm">
                <caption className="sr-only">Payments collected and new users per day</caption>
                <thead>
                  <tr className="border-b border-ink-100 text-left text-xs text-ink-500">
                    <th scope="col" className="px-4 py-2 font-medium">Date</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Collected</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Payments</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">New users</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-50" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {[...days].reverse().map((d) => (
                    <tr key={d.date} className={d.payments || d.signups ? '' : 'text-ink-400'}>
                      <td className="px-4 py-1.5">{fmtLong(d.date)}</td>
                      <td className="px-4 py-1.5 text-right">{rupees(d.collectedPaise)}</td>
                      <td className="px-4 py-1.5 text-right">{d.payments}</td>
                      <td className="px-4 py-1.5 text-right">{d.signups}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
