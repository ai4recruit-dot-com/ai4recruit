// The licence of this site: from when to when, and how to renew it.

import { licenceDay } from '../../lib/licence.js';
import { brand } from '../../config/brand.js';
import { Badge, Card, ShieldIcon } from '../ui/index.jsx';

function standing({ readOnly, endingSoon }) {
  if (readOnly) return { tone: 'red', label: 'Read-only' };
  return endingSoon ? { tone: 'yellow', label: 'Renewal due' } : { tone: 'green', label: 'Active' };
}

function progress({ startsAt, endsAt }) {
  const [start, end] = [startsAt, endsAt].map(d => new Date(d || NaN).getTime());
  return end > start ? Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100)) : null;
}

/** @param licence what licenceStatus() returns */
export default function LicenceCard({ licence }) {
  const { tone, label } = standing(licence);
  const { readOnly, startsAt, endsAt, daysRemaining, renewal, message } = licence;
  const done = progress(licence);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">Licence</p>
          <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-ink-900">{brand.name}</h2>
        </div>
        <Badge tone={tone}>{label}</Badge>
      </div>

      {endsAt ? (
        <div className="mt-5">
          <p className="text-sm text-ink-600">
            Licence period: <span className="font-medium text-ink-900">{licenceDay(startsAt)} – {licenceDay(endsAt)}</span>
          </p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-ink-900">
            {readOnly ? message : daysRemaining === 1 ? '1 day left' : `${daysRemaining} days left`}
          </p>
          {done !== null && (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-100">
              <div className={`h-full rounded-full ${readOnly ? 'bg-fail-500' : 'bg-cobalt-500'}`} style={{ width: `${done}%` }} />
            </div>
          )}
        </div>
      ) : (
        <p className="mt-5 text-sm text-ink-600">{message || 'No licence is installed.'}</p>
      )}

      {renewal && (
        <p className="mt-5 border-t border-ink-100 pt-4 text-sm text-ink-600">
          To renew, write to{' '}
          <a className="font-medium text-cobalt-600 hover:underline" href={`mailto:${renewal.email}`}>{renewal.email}</a>.
        </p>
      )}
    </Card>
  );
}

export const LicenceFootnote = () => (
  <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-500">
    <ShieldIcon className="mt-0.5 flex-shrink-0 text-ink-400" />
    <span>
      When a licence ends, nothing is deleted and nobody is locked out: the site becomes read-only until it is renewed.
    </span>
  </p>
);
