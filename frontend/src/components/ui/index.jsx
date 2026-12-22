import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { assetUrl } from '../../lib/assetUrl.js';

/* ─── Logo ───────────────────────────────────────────────────────────────── */

/* The AI4RECRUIT brand artwork, served from public/ with transparent
   backgrounds. ai4recruit-logo.png is the "Ai" mark alone (about 4:3);
   ai4recruit-wordmark.png is the mark with "AI4recruit" set beside it (about
   4.9:1), and the -light variant has the word in white for dark backgrounds.
   Callers set the height and let the width follow. */
// Through assetUrl(): on a client's domain a bare "/..." path would be fetched
// from the client's own root, so these load from the build's asset origin.
const LOGO_SRC = assetUrl('/ai4recruit-logo.png');
const WORDMARK_SRC = assetUrl('/ai4recruit-wordmark.png');
const WORDMARK_LIGHT_SRC = assetUrl('/ai4recruit-wordmark-light.png');

/**
 * On a client domain (lib/deployment.js) the product carries the client's
 * brand: their logo when one is set, otherwise their name set in type.
 */
function ClientBrand({ variant, className = '', tone = 'dark' }) {
  if (brand.logoUrl) {
    return (
      <img
        src={brand.logoUrl}
        alt={brand.name}
        draggable={false}
        className={`w-auto max-w-[200px] flex-shrink-0 object-contain ${className}`}
      />
    );
  }
  if (variant === 'mark') {
    return (
      <span
        aria-label={brand.name}
        className={`grid aspect-square place-items-center rounded-lg font-display text-sm font-semibold text-white ${className}`}
        style={{ backgroundColor: brand.primaryColor || '#1F3AE0' }}
      >
        {String(brand.name || '?').trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center font-display text-lg font-semibold tracking-tight ${tone === 'light' ? 'text-white' : 'text-ink-900'} ${className}`}>
      {brand.name}
    </span>
  );
}

export function LogoMark({ className = '', alt = '' }) {
  if (brand.whiteLabel) return <ClientBrand variant="mark" className={className} />;
  return (
    <img
      src={LOGO_SRC}
      alt={alt}
      aria-hidden={alt ? undefined : true}
      draggable={false}
      className={`w-auto object-contain ${className}`}
    />
  );
}

export function Logo({ to = '/', size = 'md', showName = true, tone = 'dark', className = '' }) {
  // The wordmark carries its own lettering, so it sits a little shorter than
  // the bare mark to read at the same visual weight.
  const markDims = size === 'sm' ? 'h-7' : size === 'lg' ? 'h-11' : 'h-9';
  const wordDims = size === 'sm' ? 'h-6' : size === 'lg' ? 'h-10' : 'h-8';

  const content = brand.whiteLabel ? (
    <span className={`inline-flex items-center ${className}`}>
      <ClientBrand
        variant={showName ? 'word' : 'mark'}
        tone={tone}
        className={showName ? (brand.logoUrl ? wordDims : '') : `${markDims}`}
      />
    </span>
  ) : (
    <span className={`inline-flex items-center ${className}`}>
      {showName ? (
        <img
          src={tone === 'light' ? WORDMARK_LIGHT_SRC : WORDMARK_SRC}
          alt={brand.name}
          draggable={false}
          className={`${wordDims} w-auto flex-shrink-0 object-contain`}
        />
      ) : (
        <LogoMark className={`${markDims} flex-shrink-0`} alt={brand.name} />
      )}
    </span>
  );

  return to ? <Link to={to} className="inline-flex rounded-lg">{content}</Link> : content;
}

/* ─── Button ─────────────────────────────────────────────────────────────── */

const VARIANTS = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
  ai: 'btn-ai',
};

export const Button = forwardRef(function Button(
  { variant = 'primary', size, loading = false, disabled, children, className = '', ...rest },
  ref
) {
  const sizeClass = size === 'sm' ? 'btn-sm' : size === 'lg' ? 'btn-lg' : '';
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${VARIANTS[variant] || VARIANTS.primary} ${sizeClass} ${className}`}
      {...rest}
    >
      {loading && <Spinner size="xs" tone={variant === 'secondary' || variant === 'ghost' ? 'ink' : 'white'} />}
      {children}
    </button>
  );
});

/* ─── Spinner ────────────────────────────────────────────────────────────── */

export function Spinner({ size = 'md', tone = 'cobalt', className = '' }) {
  const dims = { xs: 'w-3.5 h-3.5 border-2', sm: 'w-5 h-5 border-2', md: 'w-8 h-8 border-[3px]', lg: 'w-11 h-11 border-4' }[size];
  const color = { cobalt: 'border-cobalt-600', white: 'border-white', ink: 'border-ink-500' }[tone];
  return (
    <span
      role="status"
      aria-label="Loading"
      className={`inline-block flex-shrink-0 animate-spin rounded-full border-t-transparent ${dims} ${color} ${className}`}
    />
  );
}

export function LoadingScreen({ label = 'Loading' }) {
  return (
    <div className="min-h-[60vh] grid place-items-center">
      <div className="flex flex-col items-center gap-3">
        <Spinner size="lg" />
        <p className="font-mono text-2xs uppercase tracking-eyebrow text-ink-400">{label}</p>
      </div>
    </div>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

/* ─── Card ───────────────────────────────────────────────────────────────── */

export function Card({ as: Tag = 'div', interactive = false, padded = true, className = '', children, ...rest }) {
  const base = padded ? (interactive ? 'card-interactive' : 'card') : 'card-flush';
  return <Tag className={`${base} ${className}`} {...rest}>{children}</Tag>;
}

export function CardHeader({ title, description, action, className = '' }) {
  return (
    <div className={`flex items-start justify-between gap-4 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-ink-900">{title}</h2>
        {description && <p className="mt-1 text-sm text-ink-500 text-pretty">{description}</p>}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}

/* ─── Form fields ────────────────────────────────────────────────────────── */

export function Field({ label, hint, error, required, children, className = '' }) {
  const id = useId();
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="label">
          {label}
          {required && <span className="ml-0.5 text-fail-600" aria-hidden="true">*</span>}
        </label>
      )}
      {typeof children === 'function'
        ? children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })
        : children}
      {error && <p id={`${id}-error`} className="field-error">{error}</p>}
      {hint && !error && <p id={`${id}-hint`} className="hint">{hint}</p>}
    </div>
  );
}

export const Input = forwardRef(function Input({ error, className = '', ...rest }, ref) {
  return <input ref={ref} className={`input ${error ? 'input-error' : ''} ${className}`} {...rest} />;
});

/**
 * A password field with a show/hide control.
 *
 * Typing a password you cannot see is how people mistype them, and a mistyped
 * password on a signup form costs a whole round trip to find out. It matters
 * most on a phone, where a long password and a small keyboard make a typo
 * near-certain.
 *
 * Built as one component rather than repeated per page: there are nine
 * password inputs across this app, and a toggle implemented nine times is a
 * toggle that behaves nine slightly different ways.
 *
 * The button is `tabIndex={-1}` deliberately - tabbing out of a password field
 * should reach the submit button, not a decoration in between. It stays
 * reachable by pointer and by screen reader, and announces its own state.
 */
export const PasswordInput = forwardRef(function PasswordInput(
  { error, className = '', ...rest },
  ref,
) {
  const [visible, setVisible] = useState(false);

  return (
    <span className="relative block">
      <input
        ref={ref}
        type={visible ? 'text' : 'password'}
        className={`input pr-11 ${error ? 'input-error' : ''} ${className}`}
        {...rest}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible(v => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-ink-400 transition-colors hover:text-ink-700 focus-visible:text-cobalt-700"
      >
        {visible ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
      </button>
    </span>
  );
});

export const Textarea = forwardRef(function Textarea({ error, className = '', ...rest }, ref) {
  return <textarea ref={ref} className={`input resize-y ${error ? 'input-error' : ''} ${className}`} {...rest} />;
});

export const Select = forwardRef(function Select({ error, className = '', children, ...rest }, ref) {
  return (
    <select ref={ref} className={`input pr-9 ${error ? 'input-error' : ''} ${className}`} {...rest}>
      {children}
    </select>
  );
});

/* ─── Badge ──────────────────────────────────────────────────────────────── */

const TONES = {
  neutral: 'badge-neutral',
  blue: 'badge-blue',
  ai: 'badge-ai',
  green: 'badge-green',
  yellow: 'badge-yellow',
  red: 'badge-red',
};

export function Badge({ tone = 'neutral', className = '', children }) {
  return <span className={`${TONES[tone] || TONES.neutral} ${className}`}>{children}</span>;
}

/* ─── Alert ──────────────────────────────────────────────────────────────── */

const ALERTS = {
  info: 'alert-info',
  success: 'alert-success',
  warn: 'alert-warn',
  error: 'alert-error',
};

export function Alert({ tone = 'info', title, children, onDismiss, className = '' }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`${ALERTS[tone] || ALERTS.info} ${className}`}>
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={title ? 'mt-0.5 opacity-90' : ''}>{children}</div>}
      </div>
      {onDismiss && (
        <button onClick={onDismiss} aria-label="Dismiss" className="flex-shrink-0 rounded p-0.5 opacity-50 hover:opacity-100">
          <XIcon />
        </button>
      )}
    </div>
  );
}

/* ─── Score helpers ──────────────────────────────────────────────────────── */

/** Percentage from a score pair, guarding the divide-by-zero that produced NaN. */
export function toPercent(score, total) {
  if (!total || total <= 0) return 0;
  return Math.round((Number(score) || 0) / total * 100);
}

export function scoreTone(percent) {
  if (percent >= 80) return 'green';
  if (percent >= 60) return 'yellow';
  return 'red';
}

export function scoreLabel(percent) {
  if (percent >= 90) return 'Excellent';
  if (percent >= 80) return 'Strong';
  if (percent >= 70) return 'Solid';
  if (percent >= 60) return 'Mixed';
  if (percent >= 50) return 'Below bar';
  return 'Weak';
}

const METER_FILL = { green: 'bg-pass-500', yellow: 'bg-warn-500', red: 'bg-fail-500', blue: 'bg-cobalt-600' };

/**
 * A score bar. `threshold` draws the assessment's pass mark on the same scale,
 * so a number is always readable against the bar it has to clear.
 */
export function Meter({ percent, tone, threshold, showTicks = true, className = '' }) {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const fill = METER_FILL[tone || scoreTone(pct)] || METER_FILL.blue;

  return (
    <div className={`meter ${className}`} role="img" aria-label={`${pct}%${threshold != null ? `, pass mark ${threshold}%` : ''}`}>
      <div className={`meter-fill ${fill}`} style={{ width: `${pct}%` }} />
      {showTicks && <div className="meter-ticks" />}
      {threshold != null && (
        <div
          className="absolute inset-y-[-2px] w-[2px] rounded-full bg-ink-800"
          style={{ left: `calc(${Math.max(0, Math.min(100, threshold))}% - 1px)` }}
          title={`Pass mark ${threshold}%`}
        />
      )}
    </div>
  );
}

/** Large score readout: the number, its grade, and the raw fraction. */
export function ScoreReadout({ score, total, threshold, size = 'md', className = '' }) {
  const pct = toPercent(score, total);
  const tone = scoreTone(pct);
  const color = { green: 'text-pass-600', yellow: 'text-warn-600', red: 'text-fail-600' }[tone];
  const numSize = size === 'lg' ? 'text-6xl' : size === 'sm' ? 'text-2xl' : 'text-4xl';

  return (
    <div className={className}>
      <div className="flex items-baseline gap-2">
        <span className={`font-display font-semibold tabular-nums ${numSize} ${color}`}>{pct}<span className="text-[0.5em]">%</span></span>
        <Badge tone={tone}>{scoreLabel(pct)}</Badge>
      </div>
      <p className="mt-1.5 font-mono text-xs text-ink-400 tabular-nums">
        {score} of {total} points
        {threshold != null && ` · pass mark ${threshold}%`}
      </p>
    </div>
  );
}

/* ─── Empty state ────────────────────────────────────────────────────────── */

/** An empty screen is an invitation to act, so an action is required. */
export function EmptyState({ title, description, action, className = '' }) {
  return (
    <div className={`grid place-items-center rounded-card border border-dashed border-ink-200 bg-white px-6 py-16 text-center ${className}`}>
      <div className="max-w-sm">
        <h3 className="font-display text-lg font-semibold text-ink-900">{title}</h3>
        {description && <p className="mt-2 text-sm text-ink-500 text-pretty">{description}</p>}
        {action && <div className="mt-6 flex justify-center">{action}</div>}
      </div>
    </div>
  );
}

/* ─── Modal ──────────────────────────────────────────────────────────────── */

export function Modal({ title, description, onClose, children, footer, size = 'md' }) {
  const panelRef = useRef(null);
  const width = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];

  // Escape closes, focus moves into the dialog, and the page behind cannot
  // scroll while it is open.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose?.();
    }
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector('input, textarea, select, button')?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 animate-fade-in">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full ${width} animate-fade-up rounded-t-2xl bg-white shadow-lg sm:rounded-card`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-ink-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-ink-900">{title}</h3>
            {description && <p className="mt-0.5 text-sm text-ink-500">{description}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="-mr-1 flex-shrink-0 rounded-lg p-1.5 text-ink-400 hover:bg-ink-50 hover:text-ink-700">
            <XIcon />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-100 bg-ink-50/50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ─── Tabs ───────────────────────────────────────────────────────────────── */

export function Tabs({ tabs, value, onChange, className = '' }) {
  return (
    <div role="tablist" className={`flex gap-1 border-b border-ink-100 ${className}`}>
      {tabs.map(tab => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.value)}
            className={`-mb-px border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
              active
                ? 'border-cobalt-600 text-cobalt-700'
                : 'border-transparent text-ink-500 hover:border-ink-200 hover:text-ink-800'
            }`}
          >
            {tab.label}
            {tab.count != null && (
              <span className="ml-1.5 font-mono text-2xs text-ink-400 tabular-nums">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Pagination ─────────────────────────────────────────────────────────── */

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

/**
 * Controls for a long list: rows per page, which rows are showing, and
 * first / previous / next / last. A list that fits in the smallest page (10
 * rows or fewer) needs no controls, so none are shown.
 */
export function Pagination({ page, pages, total, pageSize, onPage, onPageSize, disabled = false, className = '' }) {
  if (!total || total <= PAGE_SIZE_OPTIONS[0]) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const step = 'inline-flex h-8 min-w-[2rem] items-center justify-center rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3 text-sm text-ink-600 ${className}`}>
      <label className="flex items-center gap-2">
        <span className="text-xs text-ink-500">Rows per page</span>
        <select
          value={pageSize}
          onChange={e => onPageSize(Number(e.target.value))}
          disabled={disabled}
          className="h-8 rounded-lg border border-ink-200 bg-white pl-2 pr-7 text-sm"
        >
          {PAGE_SIZE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-1.5">
        <span className="mr-2 text-xs tabular-nums text-ink-500">
          {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
        </span>
        <button type="button" className={step} onClick={() => onPage(1)} disabled={disabled || page <= 1} aria-label="First page">«</button>
        <button type="button" className={step} onClick={() => onPage(page - 1)} disabled={disabled || page <= 1} aria-label="Previous page">‹</button>
        <span className="px-1.5 text-xs tabular-nums text-ink-600">Page {page} of {pages}</span>
        <button type="button" className={step} onClick={() => onPage(page + 1)} disabled={disabled || page >= pages} aria-label="Next page">›</button>
        <button type="button" className={step} onClick={() => onPage(pages)} disabled={disabled || page >= pages} aria-label="Last page">»</button>
      </div>
    </div>
  );
}

/* ─── Icons ──────────────────────────────────────────────────────────────── */
// Inline strokes rather than an icon dependency, sized to the 16px text grid.

function icon(path, { size = 16, fill = false } = {}) {
  return function Icon({ className = '', ...rest }) {
    return (
      <svg
        width={size} height={size} viewBox="0 0 24 24"
        fill={fill ? 'currentColor' : 'none'}
        stroke={fill ? 'none' : 'currentColor'}
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className={`flex-shrink-0 ${className}`} {...rest}
      >
        {path}
      </svg>
    );
  };
}

export const XIcon = icon(<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>);
export const PlusIcon = icon(<><path d="M12 5v14" /><path d="M5 12h14" /></>);
export const CheckIcon = icon(<path d="M20 6 9 17l-5-5" />);
export const ArrowRightIcon = icon(<><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></>);
export const ArrowLeftIcon = icon(<><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></>);
export const CopyIcon = icon(<><rect width="13" height="13" x="9" y="9" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>);
export const TrashIcon = icon(<><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></>);
export const ClipboardIcon = icon(<><rect width="8" height="4" x="8" y="2" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M9 13h6" /><path d="M9 17h4" /></>);
export const VideoIcon = icon(<><path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" /><rect x="2" y="6" width="14" height="12" rx="2" /></>);
export const FileTextIcon = icon(<><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h6" /><path d="M9 13h6" /><path d="M9 17h4" /></>);
export const SettingsIcon = icon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></>);
export const LogOutIcon = icon(<><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" /></>);
export const MenuIcon = icon(<><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h16" /></>);
export const ShieldIcon = icon(<><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z" /></>);
export const PencilIcon = icon(<><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" /></>);
export const SparkIcon = icon(<path d="M12 3l1.9 5.4L19 10l-5.1 1.6L12 17l-1.9-5.4L5 10l5.1-1.6L12 3Z" />);
export const CameraIcon = icon(<><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></>);
export const ClockIcon = icon(<><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>);
export const CodeIcon = icon(<><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></>);
export const UsersIcon = icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>);
export const AlertIcon = icon(<><circle cx="12" cy="12" r="9" /><path d="M12 8v4" /><path d="M12 16h.01" /></>);
export const MailIcon = icon(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m2 7 10 6 10-6" /></>);
export const ListIcon = icon(<><path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" /></>);
export const WifiIcon = icon(<><path d="M2 8.5a16 16 0 0 1 20 0" /><path d="M5 12.5a11 11 0 0 1 14 0" /><path d="M8.5 16.5a6 6 0 0 1 7 0" /><path d="M12 20h.01" /></>);
export const WindowIcon = icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /><path d="M7 6.5h.01" /><path d="M10 6.5h.01" /></>);
export const CameraOffIcon = icon(<><path d="M2 2l20 20" /><path d="M9.5 4h5L17 7h3a2 2 0 0 1 2 2v9a2 2 0 0 1-.4 1.2" /><path d="M18 18H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1" /><path d="M9.9 10.1a3 3 0 0 0 4.1 4.2" /></>);
export const BriefcaseIcon = icon(<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" /><path d="M2 13h20" /></>);
export const CardIcon = icon(<><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /><path d="M6 15h4" /></>);
export const EyeIcon = icon(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>);
export const EyeOffIcon = icon(<><path d="M2 2l20 20" /><path d="M6.7 6.7C4.1 8.3 2 12 2 12s3.6 7 10 7c2 0 3.7-.7 5.1-1.6" /><path d="M9.9 5.2A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a18 18 0 0 1-2.3 3.2" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>);
export const ChatIcon = icon(<><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" /><path d="M8 9h8" /><path d="M8 13h5" /></>);
export const MicIcon = icon(<><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><path d="M12 19v3" /></>);
export const MicOffIcon = icon(<><path d="M2 2l20 20" /><path d="M18.9 13.2A7 7 0 0 0 19 12v-2" /><path d="M5 10v2a7 7 0 0 0 12 5" /><path d="M15 9.3V5a3 3 0 0 0-5.7-1.3" /><path d="M9 9v3a3 3 0 0 0 5.1 2.1" /><path d="M12 19v3" /></>);
export const VolumeOffIcon = icon(<><path d="M11 5 6 9H2v6h4l5 4V5Z" /><path d="m22 9-6 6" /><path d="m16 9 6 6" /></>);
export const SunIcon = icon(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.9 4.9 1.4 1.4" /><path d="m17.7 17.7 1.4 1.4" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.3 17.7-1.4 1.4" /><path d="m19.1 4.9-1.4 1.4" /></>);
