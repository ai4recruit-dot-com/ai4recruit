import { brand } from '../../config/brand.js';
import { Alert, Badge, Card, CheckIcon, ShieldIcon } from '../ui/index.jsx';

/*
 * A company's licence as the company itself reads it: whether it is running,
 * and from when to when. On the recruiter's Licence page and in a client's own
 * admin panel. The super admin sets it (components/admin/LicencePanel.jsx).
 */

const longDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '-';

const longDateTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '-';

const KIND_LABEL = {
  licensed: 'Annual licence',
  trial: 'Trial',
  'no-trial': 'No licence yet',
  legacy: 'Active account',
};

/** Where the licence stands, as one label and one tone. */
function standing(licence) {
  if (!licence) return { tone: 'neutral', label: '-' };
  if (licence.kind === 'licensed') {
    if (licence.reason === 'suspended') return { tone: 'yellow', label: 'Paused' };
    if (licence.reason === 'expired') return { tone: 'red', label: 'Expired' };
    if (licence.daysRemaining !== null && licence.daysRemaining <= 30) return { tone: 'yellow', label: 'Renewal due' };
    return { tone: 'green', label: 'Active' };
  }
  if (licence.kind === 'trial') return licence.active ? { tone: 'blue', label: 'Trial running' } : { tone: 'red', label: 'Trial ended' };
  if (licence.kind === 'no-trial') return { tone: 'red', label: 'Read-only' };
  return { tone: 'green', label: 'Active' };
}

/** How far through the period we are, for the bar under the dates. */
function progress(licence) {
  if (!licence?.startsAt || !licence?.endsAt) return null;
  const start = new Date(licence.startsAt).getTime();
  const end = new Date(licence.endsAt).getTime();
  if (!(end > start)) return null;
  return Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100));
}

function remainingText(licence) {
  if (!licence?.endsAt) return null;
  if (licence.reason === 'suspended') return 'Paused';
  if (!licence.active) return `Ended on ${longDate(licence.endsAt)}`;
  if (licence.kind === 'trial') {
    const h = licence.hoursRemaining ?? 0;
    return h === 1 ? '1 hour left' : `${h} hours left`;
  }
  const d = licence.daysRemaining ?? 0;
  return d === 1 ? '1 day left' : `${d} days left`;
}

/** Said when the licence is ending soon, or is not running. */
export function LicenceNotice({ licence }) {
  if (licence.active) {
    if (licence.kind === 'licensed' && licence.daysRemaining !== null && licence.daysRemaining <= 30) {
      return (
        <Alert tone="warn" title={`Your licence ends ${licence.daysRemaining <= 1 ? 'very soon' : `in ${licence.daysRemaining} days`}`}>
          Renew before {longDate(licence.endsAt)} and nothing changes for your team.
        </Alert>
      );
    }
    return null;
  }
  return (
    <Alert tone="error" title="This account is read-only">
      {licence.message || 'Your licence is not running.'} Your assessments, results and reports are all still here and
      can be opened and downloaded. Creating new assessments, invitations and interviews resumes as soon as the licence
      is renewed.
    </Alert>
  );
}

/** `data` is what GET /billing/licence and GET /client-admin/licence return. */
export function LicenceCard({ data }) {
  const licence = data.licence;
  const s = standing(licence);
  const pct = progress(licence);
  const isTrial = licence.kind === 'trial';
  const showDate = isTrial ? longDateTime : longDate;
  const contact = data.contactEmail || brand.supportEmail;

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">{KIND_LABEL[licence.kind] || 'Licence'}</p>
          <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-ink-900">
            {data.company || 'Your company'}
          </h2>
        </div>
        <Badge tone={s.tone}>{s.tone === 'green' && <CheckIcon />} {s.label}</Badge>
      </div>

      {licence.startsAt && licence.endsAt ? (
        <div className="mt-5">
          <p className="text-sm text-ink-600">
            {isTrial ? 'Trial period' : 'Licence period'}:{' '}
            <span className="font-medium text-ink-900">{showDate(licence.startsAt)} – {showDate(licence.endsAt)}</span>
          </p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-ink-900">{remainingText(licence)}</p>

          {pct !== null && (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-100">
              <div
                className={`h-full rounded-full ${licence.active ? 'bg-cobalt-500' : 'bg-fail-500'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}

          {isTrial && licence.roles && (
            <p className="mt-3 text-xs text-ink-500">
              Used on the trial: {licence.roles.used} of {licence.roles.limit} assessments
              {licence.roles.jobs ? `, ${licence.roles.jobs.used} of ${licence.roles.jobs.limit} job openings` : ''}.
            </p>
          )}
        </div>
      ) : (
        <p className="mt-5 text-sm text-ink-600">
          {licence.kind === 'legacy' ? 'Your account is active.' : (licence.message || 'There is no licence on this account yet.')}
        </p>
      )}

      <p className="mt-5 border-t border-ink-100 pt-4 text-sm text-ink-600">
        {licence.kind === 'licensed' ? 'To renew' : 'To get a licence'}, contact us at{' '}
        <a className="font-medium text-cobalt-600 hover:underline" href={`mailto:${contact}`}>{contact}</a>.
      </p>
    </Card>
  );
}

export const LicenceFootnote = () => (
  <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-500">
    <ShieldIcon className="mt-0.5 flex-shrink-0 text-ink-400" />
    <span>
      If a licence lapses, nothing is deleted and nobody is locked out: the account becomes read-only until it is
      renewed. Reminders are emailed 30, 7 and 1 days before the end date.
    </span>
  </p>
);
