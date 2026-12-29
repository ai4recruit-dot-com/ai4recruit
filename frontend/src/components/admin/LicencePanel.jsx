import { useState } from 'react';
import { adminAPI, errorMessage } from '../../api.js';
import { Modal, Button, Field, Input, Textarea, Select } from '../ui/index.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';
import { useToast } from '../../lib/toast.jsx';

/*
 * A company's licence, and every operator action on it.
 *
 * AI4RECRUIT is licensed directly, a year at a time. A licence is simply a
 * period - from a start date to an end date - and this panel is where it is
 * kept: setting the dates, renewing for another year, sending a renewal
 * notice, and for a trial, how much it may create. Only the dates are kept here;
 * payment happens outside the app. Nothing here locks an account - a
 * licence that ends or is paused leaves the account read-only.
 *
 * Used on the customer page and in the Licences list, so both show the same
 * thing and offer the same actions.
 */

export const KIND_LABEL = {
  licensed: 'Licensed',
  trial: 'Trial',
  'no-trial': 'No licence',
  legacy: 'Old plan (pre-licence)',
};

export function licenceTone(view) {
  if (!view) return 'bg-ink-100 text-ink-700';
  if (view.kind === 'licensed') {
    if (view.reason === 'suspended') return 'bg-amber-100 text-amber-800';
    if (view.reason === 'expired') return 'bg-red-100 text-red-700';
    if (view.daysRemaining !== null && view.daysRemaining <= 30) return 'bg-amber-100 text-amber-800';
    return 'bg-green-100 text-green-800';
  }
  if (view.kind === 'trial') return view.active ? 'bg-cobalt-100 text-cobalt-800' : 'bg-red-100 text-red-700';
  if (view.kind === 'no-trial') return 'bg-red-100 text-red-700';
  return 'bg-ink-100 text-ink-700';
}

export function licenceStatusText(view) {
  if (!view) return '-';
  if (view.kind === 'licensed') {
    if (view.reason === 'suspended') return 'Paused';
    if (view.reason === 'expired') return 'Expired';
    if (view.daysRemaining !== null && view.daysRemaining <= 30) {
      return `Renewal due · ${view.daysRemaining === 1 ? '1 day' : `${view.daysRemaining} days`} left`;
    }
    return 'Active · 12-month licence';
  }
  if (view.kind === 'trial') return view.active ? `Trial · ${view.hoursRemaining}h left` : 'Trial ended';
  if (view.kind === 'no-trial') return 'Needs licence';
  return 'Old plan · set a licence';
}

/** How long a licence runs, from its own dates: "12 months" for a normal one. */
export function licenceTerm(view) {
  if (!view?.startsAt || !view?.endsAt) return null;
  const days = (new Date(view.endsAt) - new Date(view.startsAt)) / 86400000;
  if (!Number.isFinite(days) || days <= 0) return null;
  if (days < 45) return `${Math.round(days)} days`;
  const months = Math.round(days / 30.44);
  return months === 12 ? '12 months (1 year)' : `${months} months`;
}

const shortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';

/** yyyy-mm-dd for a date input, in local time. */
const inputDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const addYear = (yyyyMmDd) => {
  const d = new Date(`${yyyyMmDd}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setFullYear(d.getFullYear() + 1);
  return inputDate(d.toISOString());
};

/** The end date a 12-month renewal gives: on from the current end while it is still running, else from today. */
function renewedEnd(view) {
  const now = new Date();
  const end = view.endsAt ? new Date(view.endsAt) : null;
  const stillRunning = !!end && !Number.isNaN(end.getTime()) && end > now;
  const next = new Date(stillRunning ? end : now);
  next.setFullYear(next.getFullYear() + 1);
  return { stillRunning, endsAt: next.toISOString() };
}

// Actions without an entry here (older records included) show a generic label
// and only their dates.
const HISTORY_LABEL = {
  created: 'Licence created',
  updated: 'Licence updated',
  paused: 'Licence paused',
  resumed: 'Licence resumed',
  renewed: 'Renewed for 12 months',
  notice: 'Renewal notice sent',
  'trial-limit': 'Trial limit changed',
};

/** What a trial has used: "3 of 5 assessments, 1 of 5 jobs". */
export const trialUse = (roles) =>
  `${roles.used} of ${roles.limit} assessments${roles.jobs ? `, ${roles.jobs.used} of ${roles.jobs.limit} jobs` : ''}`;

/** One number, for each of the two: "5 assessments + 5 jobs". */
const limitText = (n) => `${n} assessment${n === 1 ? '' : 's'} + ${n} job${n === 1 ? '' : 's'}`;

function historyDetail(h) {
  if (h.action === 'notice') return h.sent ? 'Emailed' : `Not sent${h.error ? `: ${h.error}` : ''}`;
  if (h.action === 'trial-limit') return limitText(h.trialRoleLimit);
  if (h.startsAt && h.endsAt) return `${shortDate(h.startsAt)} – ${shortDate(h.endsAt)}`;
  if (h.endsAt) return `to ${shortDate(h.endsAt)}`;
  return '';
}

/* ── Dialogs ──────────────────────────────────────────────────────────── */

function LicenceDialog({ view, onClose, onSaved }) {
  const toast = useToast();
  const current = view.licence;
  const today = inputDate(new Date().toISOString());
  const [form, setForm] = useState(() => ({
    startsAt: inputDate(current?.startsAt) || today,
    endsAt: inputDate(current?.endsAt) || addYear(today),
    status: current?.status || 'active',
    notes: current?.notes || '',
    notify: !current,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function save() {
    setBusy(true);
    setError('');
    try {
      const result = await adminAPI.setLicence(view.email, {
        startsAt: form.startsAt ? new Date(`${form.startsAt}T00:00:00`).toISOString() : undefined,
        endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59`).toISOString() : undefined,
        status: form.status,
        notes: form.notes,
        notify: form.notify,
      });
      toast.success(current ? 'Licence updated' : 'Licence created');
      onSaved(result);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the licence.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={current ? 'Edit licence' : 'Set up licence'}
      size="lg"
      description={`${view.companyName || view.email} · 12 months by default.`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} loading={busy}>{current ? 'Save changes' : 'Create licence'}</Button>
        </>
      )}
    >
      <div className="space-y-4">
        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts">
            {(props) => <Input {...props} type="date" value={form.startsAt} onChange={(e) => setForm(f => ({ ...f, startsAt: e.target.value, endsAt: current ? f.endsAt : addYear(e.target.value) }))} />}
          </Field>
          <Field label="Ends">
            {(props) => <Input {...props} type="date" value={form.endsAt} onChange={set('endsAt')} />}
          </Field>
        </div>
        <Field label="Status" hint="Paused makes the account read-only until it is resumed. Nothing is deleted.">
          {(props) => (
            <Select {...props} value={form.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="suspended">Paused</option>
            </Select>
          )}
        </Field>
        <Field label="Internal notes" hint="Only operators see this.">
          {(props) => <Textarea {...props} rows={2} value={form.notes} onChange={set('notes')} placeholder="Contact, terms agreed…" />}
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={form.notify} onChange={set('notify')} className="h-4 w-4 rounded border-ink-300" />
          Email the customer that their licence is active
        </label>
      </div>
    </Modal>
  );
}

function NoticeDialog({ view, onClose, onSent }) {
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    setBusy(true);
    setError('');
    try {
      await adminAPI.sendLicenceNotice(view.email, { message });
      toast.success(`Renewal notice emailed to ${view.email}`);
      onSent();
    } catch (err) {
      setError(errorMessage(err, 'Could not send the notice.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Send renewal notice"
      description={`Emails ${view.email} a reminder of the licence end date (${shortDate(view.endsAt)}).`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={send} loading={busy}>Send notice</Button>
        </>
      )}
    >
      {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <Field label="Personal note (optional)" hint="Added to the email.">
        {(props) => <Textarea {...props} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Thanks for a great first year - happy to walk your team through what's new." />}
      </Field>
    </Modal>
  );
}

/** "Renew 1 year", asked in the product's own dialog rather than window.confirm(). */
function RenewDialog({ view, onClose, onSaved }) {
  const toast = useToast();
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const next = renewedEnd(view);

  async function renew() {
    setBusy(true);
    try {
      const result = await adminAPI.renewLicence(view.email, { notify });
      const endsAt = result?.licence?.endsAt || next.endsAt;
      toast.success(`Licence renewed - now runs to ${shortDate(endsAt)}`);
      onSaved(result);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not renew the licence.'));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Renew for 1 year?"
      description={view.companyName || view.email}
      confirmLabel="Renew 1 year"
      tone="primary"
      loading={busy}
      onConfirm={renew}
      onCancel={onClose}
    >
      <div className="space-y-3 text-sm text-ink-600">
        <p className="text-pretty">
          {next.stillRunning
            ? `Adds 12 months to the current end date (${shortDate(view.endsAt)}).`
            : 'The licence is not running, so the new 12 months start today.'}
          {' '}The licence is set to Active.
        </p>
        <p className="rounded-lg border border-ink-100 bg-ink-50 px-3 py-2 text-ink-800">
          New end date: <strong className="font-semibold">{shortDate(next.endsAt)}</strong>
        </p>
        <label className="flex items-center gap-2 text-ink-700">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} disabled={busy} className="h-4 w-4 rounded border-ink-300" />
          Email the customer the new licence period
        </label>
      </div>
    </ConfirmDialog>
  );
}

/* ── Panel ────────────────────────────────────────────────────────────── */

export default function LicencePanel({ view, onChanged, compact = false }) {
  const toast = useToast();
  const [dialog, setDialog] = useState(null);
  const [limitBusy, setLimitBusy] = useState(false);

  if (!view) return null;
  const isTrial = view.kind === 'trial' || view.kind === 'no-trial';

  function saved(result) {
    setDialog(null);
    onChanged?.(result);
  }

  async function changeLimit(e) {
    const limit = Number(e.target.value);
    setLimitBusy(true);
    try {
      const result = await adminAPI.setTrialLimit(view.email, limit);
      toast.success(`Trial limit set to ${limitText(limit)}`);
      onChanged?.(result);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not change the trial limit.'));
    } finally {
      setLimitBusy(false);
    }
  }

  const limitValue = view.roles?.limit ?? view.trialRoleLimit ?? 5;

  return (
    <section className="overflow-hidden rounded-xl border border-ink-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-100 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink-900">Licence</h3>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${licenceTone(view)}`}>{licenceStatusText(view)}</span>
            <span className="rounded-full bg-ink-100 px-2 py-0.5 text-2xs text-ink-600">{KIND_LABEL[view.kind] || view.kind}</span>
          </div>
          <p className="mt-1 text-xs text-ink-500">
            {view.kind === 'licensed'
              ? `${licenceTerm(view) || '12-month'} licence · ${shortDate(view.startsAt)} – ${shortDate(view.endsAt)}`
              : view.kind === 'trial'
                ? `Trial ${view.active ? 'ends' : 'ended'} ${dateTime(view.endsAt)}${view.roles ? ` · used ${trialUse(view.roles)}` : ''}`
                : view.kind === 'no-trial'
                  ? 'Trial refused at signup (already used) · read-only until licensed'
                  : 'On an old monthly plan from before licences · fully active until you set its 12-month licence'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={view.kind === 'licensed' ? 'secondary' : 'primary'} onClick={() => setDialog('licence')}>
            {view.kind === 'licensed' ? 'Edit licence' : 'Set up licence'}
          </Button>
          {view.kind === 'licensed' && (
            <>
              <Button size="sm" onClick={() => setDialog('renew')}>Renew 1 year</Button>
              <Button size="sm" variant="secondary" onClick={() => setDialog('notice')}>Send renewal notice</Button>
            </>
          )}
        </div>
      </div>

      {!compact && (
        <div className="grid gap-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <dl className="space-y-0 border-b border-ink-100 px-5 py-3 sm:border-b-0 sm:border-r">
            {[
              ['Starts', shortDate(view.startsAt)],
              ['Ends', shortDate(view.endsAt)],
              ['Time left', view.active
                ? (view.kind === 'trial' ? `${view.hoursRemaining}h` : view.daysRemaining !== null ? `${view.daysRemaining} days` : '-')
                : 'Read-only'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-ink-100 py-2 text-sm last:border-0">
                <dt className="text-xs text-ink-500">{k}</dt>
                <dd className="text-right text-ink-800">{v}</dd>
              </div>
            ))}
            {view.created && (
              <div className="flex justify-between gap-4 border-b border-ink-100 py-2 text-sm">
                <dt className="text-xs text-ink-500">Created so far</dt>
                <dd className="text-right text-ink-800">
                  {isTrial && view.roles
                    ? trialUse(view.roles)
                    : `${view.created.assessments} assessments, ${view.created.jobs} jobs (no limit)`}
                </dd>
              </div>
            )}
            {isTrial && (
              <div className="flex items-center justify-between gap-4 py-2 text-sm">
                <dt className="text-xs text-ink-500">Free trial limit</dt>
                <dd>
                  <select
                    value={limitValue}
                    onChange={changeLimit}
                    disabled={limitBusy}
                    className="rounded-md border border-ink-200 bg-white px-2 py-1 text-sm text-ink-800"
                    aria-label="Free trial limit"
                  >
                    {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{limitText(n)}</option>)}
                  </select>
                </dd>
              </div>
            )}
            {view.licence?.notes && (
              <p className="mt-2 rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-600"><span className="font-medium">Notes:</span> {view.licence.notes}</p>
            )}
          </dl>

          <div className="px-5 py-3">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-500">History</p>
            {view.history?.length ? (
              <ul className="space-y-2">
                {[...view.history].reverse().slice(0, 8).map((h, i) => (
                  <li key={`${h.at}-${i}`} className="text-xs">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-ink-800">{HISTORY_LABEL[h.action] || 'Licence change'}</span>
                      <span className="flex-shrink-0 text-ink-400">{shortDate(h.at)}</span>
                    </div>
                    <p className="text-ink-500">{historyDetail(h)}{h.by ? ` · ${h.by}` : ''}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">No licence changes yet.</p>
            )}
          </div>
        </div>
      )}

      {dialog === 'licence' && <LicenceDialog view={view} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog === 'renew' && <RenewDialog view={view} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog === 'notice' && <NoticeDialog view={view} onClose={() => setDialog(null)} onSent={() => { setDialog(null); onChanged?.(null); }} />}
    </section>
  );
}
