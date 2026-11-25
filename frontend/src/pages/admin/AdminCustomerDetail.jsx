import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import { adminAPI, errorMessage } from '../../api.js';
import { Modal, Button, Field, Input, Textarea } from '../../components/ui/index.jsx';

/*
 * One customer in full.
 *
 * Everything here is about the recruiter and their company. Their assessments
 * appear as titles and counts, and candidates only as numbers - the people a
 * customer is interviewing are the customer's data, not ours to browse.
 */

const PLAN_TONES = {
  free: 'bg-ink-100 text-ink-700',
  growth: 'bg-cobalt-100 text-cobalt-800',
  scale: 'bg-green-100 text-green-800',
};

function Row({ label, value, href }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-ink-100 last:border-0">
      <span className="text-xs text-ink-500 flex-shrink-0 pt-0.5">{label}</span>
      {value ? (
        href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-cobalt-600 hover:underline text-right break-all"
          >
            {value}
          </a>
        ) : (
          <span className="text-sm text-ink-800 text-right break-words">{value}</span>
        )
      ) : (
        <span className="text-sm text-ink-300 italic">Not provided</span>
      )}
    </div>
  );
}

function Metric({ label, value, sub }) {
  return (
    <div className="bg-white border border-ink-200 rounded-xl p-4">
      <p className="text-xs text-ink-500 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-xl font-bold text-ink-900 tabular-nums">{value}</p>
      {sub && <p className="text-xs text-ink-400 mt-0.5">{sub}</p>}
    </div>
  );
}

const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

const shortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

const money = (paise) => `₹${((Number(paise) || 0) / 100).toLocaleString('en-IN')}`;

/*
 * Account status, and the switch.
 *
 * This is the operator's half of the deactivation rule: a customer whose
 * payment lapsed cannot reactivate themselves, cannot pay their way back in,
 * and has no self-service route at all. This panel is the only thing in the
 * product that can switch an account back on, which is why it states plainly
 * what it is about to do and asks for a reason that ends up in the audit trail.
 */
function StatusPanel({ customer, history, onChanged }) {
  const [dialog, setDialog] = useState(null);      // 'activate' | 'deactivate'
  const [note, setNote] = useState('');
  const [extendDays, setExtendDays] = useState('30');
  const [reason, setReason] = useState('admin');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // An API that predates account status sends neither field. Absent must read
  // as active: showing "Deactivated" for every customer because a deployment is
  // one version behind would be a far worse lie than showing nothing.
  const active = customer.accountActive !== false;

  function close() {
    setDialog(null);
    setNote('');
    setError('');
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = dialog === 'activate'
        ? await adminAPI.activateCustomer(customer.email, {
            note: note || undefined,
            // Reactivating without putting a paid period back would let the
            // very next sweep suspend the account again.
            extendDays: extendDays ? Number(extendDays) : undefined,
            notify,
          })
        : await adminAPI.deactivateCustomer(customer.email, {
            note: note || undefined,
            reason,
            notify,
          });
      onChanged(result);
      close();
    } catch (err) {
      setError(errorMessage(err, 'Could not change the account status.'));
    } finally {
      setBusy(false);
    }
  }

  const reasonLabel = {
    payment_overdue: 'Payment overdue',
    admin: 'Deactivated by an administrator',
  }[customer.statusReason] || customer.statusReason;

  return (
    <>
      <div className={`rounded-xl border p-5 ${
        active ? 'border-ink-200 bg-white' : 'border-red-200 bg-red-50'
      }`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${active ? 'bg-green-500' : 'bg-red-500'}`} />
              <h3 className="text-sm font-semibold text-ink-900">
                Account {active ? 'active' : 'deactivated'}
              </h3>
              {customer.pendingSuspension && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-2xs font-medium text-amber-700">
                  grace elapsed
                </span>
              )}
            </div>

            {active ? (
              <p className="text-xs text-ink-500">
                {customer.renewsAt
                  ? <>Paid period ends {shortDate(customer.renewsAt)}
                      {customer.daysRemaining !== null && customer.daysRemaining >= 0
                        ? ` · ${customer.daysRemaining} days left`
                        : ''}
                      {customer.inGrace ? ' · in grace period' : ''}
                    </>
                  : 'Free plan - never suspended for non-payment.'}
              </p>
            ) : (
              <p className="text-xs text-red-700">
                {reasonLabel}
                {customer.statusChangedAt ? ` · ${dateTime(customer.statusChangedAt)}` : ''}
                {customer.statusChangedBy ? ` · by ${customer.statusChangedBy}` : ''}
              </p>
            )}

            {customer.statusNote && (
              <p className="mt-1.5 text-xs italic text-ink-500">“{customer.statusNote}”</p>
            )}

            {!active && (
              <p className="mt-2 text-xs text-red-700">
                Sign-in is refused and sessions already open have stopped working. Nothing has been deleted.
              </p>
            )}
          </div>

          <div className="flex flex-shrink-0 gap-2">
            {active ? (
              <button
                onClick={() => { setDialog('deactivate'); setReason('admin'); }}
                className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm text-red-700 transition-colors hover:bg-red-50"
              >
                Deactivate
              </button>
            ) : (
              <button
                onClick={() => setDialog('activate')}
                className="rounded-lg bg-green-600 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-green-700"
              >
                Reactivate
              </button>
            )}
          </div>
        </div>

        {history?.length > 0 && (
          <div className="mt-4 border-t border-ink-100 pt-3">
            <p className="mb-2 text-xs text-ink-500">Status history</p>
            <ul className="space-y-1.5">
              {[...history].reverse().slice(0, 5).map((entry, i) => (
                <li key={i} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="text-ink-600">
                    <span className="text-ink-400">{entry.from}</span>
                    {' → '}
                    <span className="font-medium text-ink-800">{entry.to}</span>
                    {entry.reason && <span className="ml-1.5 text-ink-400">({entry.reason})</span>}
                    <span className="ml-1.5 text-ink-400">by {entry.by}</span>
                  </span>
                  <span className="flex-shrink-0 text-ink-400">{shortDate(entry.at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {dialog && (
        <Modal
          title={dialog === 'activate' ? 'Reactivate this account' : 'Deactivate this account'}
          description={customer.email}
          onClose={busy ? undefined : close}
          footer={
            <>
              <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
              <Button
                variant={dialog === 'activate' ? 'primary' : 'danger'}
                loading={busy}
                onClick={submit}
              >
                {dialog === 'activate' ? 'Reactivate' : 'Deactivate'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            {error && <div className="alert-error text-sm"><div className="min-w-0 flex-1">{error}</div></div>}

            <p className="text-sm text-ink-600 text-pretty">
              {dialog === 'activate'
                ? 'They will be able to sign in again immediately. Everything they had is intact.'
                : 'They will be signed out and refused at the sign-in screen. No data is deleted, and only an administrator can reverse this.'}
            </p>

            {dialog === 'deactivate' && (
              <Field label="Reason">
                {(props) => (
                  <select {...props} value={reason} onChange={(e) => setReason(e.target.value)} className="input pr-9">
                    <option value="admin">Administrative decision</option>
                    <option value="payment_overdue">Payment overdue</option>
                  </select>
                )}
              </Field>
            )}

            {dialog === 'activate' && (
              <Field
                label="Grant a paid period of"
                hint="Days. Without one, an expired account is suspended again by the next sweep. Leave blank to reactivate without extending."
              >
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min="1"
                    max="3650"
                    value={extendDays}
                    onChange={(e) => setExtendDays(e.target.value)}
                    placeholder="30"
                  />
                )}
              </Field>
            )}

            <Field label="Note" hint="Stored on the audit trail, and included in the email if one is sent.">
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={dialog === 'activate' ? 'Invoice A4R-2026-… settled by bank transfer.' : 'Reason for the record…'}
                />
              )}
            </Field>

            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-ink-300 text-cobalt-600 focus:ring-cobalt-500"
              />
              <span>Email the customer about this change</span>
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

export default function AdminCustomerDetail() {
  const { email } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminAPI.customer(email)
      .then(d => { if (!cancelled) setData(d); })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load this customer.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [email]);

  const customer = data?.customer;

  // Sections added after the first release are read through a default rather
  // than directly, so this page still renders against an API that predates
  // them. An operator opening a customer during a support call must never get
  // a blank screen because one deployment is a version behind the other.
  const payments = data?.payments || { data: [], total: 0, collectedPaise: 0, lastPaymentAt: null };

  /** Folds an activate/deactivate result back in without a full reload. */
  function applyStatusChange(result) {
    setData(current => current && {
      ...current,
      customer: result.customer,
      statusHistory: result.statusHistory || current.statusHistory,
    });
  }

  async function downloadInvoice(id) {
    setDownloading(id);
    try {
      await adminAPI.downloadInvoice(id);
    } catch (err) {
      setError(errorMessage(err, 'Could not download that invoice.'));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <AdminShell
      title={customer?.name || 'Customer'}
      description={customer?.email || email}
      actions={
        <Link to="/admin/customers" className="text-sm text-cobalt-600 hover:underline">
          ← All customers
        </Link>
      }
    >
      {loading && (
        <div className="space-y-4">
          <div className="h-28 bg-white border border-ink-200 rounded-xl animate-pulse" />
          <div className="h-64 bg-white border border-ink-200 rounded-xl animate-pulse" />
        </div>
      )}

      {error && !loading && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-5">
          <p className="text-sm text-red-700">{error}</p>
          <Link to="/admin/customers" className="text-xs text-cobalt-600 hover:underline mt-2 inline-block">
            Back to customers
          </Link>
        </div>
      )}

      {customer && !loading && (
        <div className="space-y-6">
          {/* Identity */}
          <div className="bg-white border border-ink-200 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 mb-1">
                  <h2 className="text-lg font-bold text-ink-900">{customer.name}</h2>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${PLAN_TONES[customer.plan]}`}>
                    {customer.planName}
                  </span>
                </div>
                <a href={`mailto:${customer.email}`} className="text-sm text-cobalt-600 hover:underline">
                  {customer.email}
                </a>
                <p className="text-xs text-ink-400 mt-1.5">
                  Joined {dateTime(customer.createdAt) || 'unknown'}
                  {customer.lastLoginAt
                    ? ` · last seen ${dateTime(customer.lastLoginAt)}`
                    : ' · never signed in'}
                </p>
              </div>

              <div className="text-right">
                <p className="text-xs text-ink-500 mb-1">Profile completeness</p>
                <div className="flex items-center gap-2">
                  <div className="w-24 h-1.5 bg-ink-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${customer.profileCompleteness === 100 ? 'bg-green-500' : customer.profileCompleteness >= 50 ? 'bg-amber-500' : 'bg-red-400'}`}
                      style={{ width: `${customer.profileCompleteness}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-ink-700 tabular-nums">
                    {customer.profileCompleteness}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Whether they can sign in, and the only switch that changes it. */}
          <StatusPanel
            customer={customer}
            history={data.statusHistory}
            onChanged={applyStatusChange}
          />

          {/* Usage */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Metric
              label="Assessments"
              value={data.activity.assessments}
              sub={`${customer.usage.assessmentsCreated} created all time`}
            />
            <Metric
              label="Free allowance"
              value={
                customer.usage.freeAssessmentsRemaining === null
                  ? 'Unlimited'
                  : `${customer.usage.freeAssessmentsUsed}/3 used`
              }
              sub={
                customer.usage.freeAssessmentsRemaining === null
                  ? 'On a paid plan'
                  : `${customer.usage.freeAssessmentsRemaining} remaining`
              }
            />
            <Metric
              label="Candidates"
              value={data.activity.candidateSessions}
              sub={`${data.activity.completedSessions} completed`}
            />
            <Metric
              label="Interviews"
              value={data.activity.interviews}
              sub={
                customer.usage.candidateLimit === null
                  ? 'Unlimited invites'
                  : `${customer.usage.candidatesThisMonth}/${customer.usage.candidateLimit} invites this month`
              }
            />
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Company */}
            <div className="bg-white border border-ink-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-ink-900 mb-3">Company</h3>
              <Row label="Company name" value={customer.companyName} />
              <Row
                label="Website"
                value={customer.companyWebsite?.replace(/^https?:\/\//, '')}
                href={customer.companyWebsite}
              />
              <Row label="Industry" value={customer.industry} />
              <Row label="Company size" value={customer.companySize ? `${customer.companySize} employees` : null} />
              <Row label="Address" value={customer.companyAddress} />
              <Row label="Country" value={customer.country} />
              <Row label="Email domain" value={customer.domain} />
            </div>

            {/* Contact + billing */}
            <div className="space-y-6">
              <div className="bg-white border border-ink-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-ink-900 mb-3">Contact</h3>
                <Row label="Full name" value={customer.name} />
                <Row label="Job title" value={customer.jobTitle} />
                {/* Who to address a billing question to, when that is not the
                    person who opened the account. */}
                <Row label="Contact person" value={customer.contactPerson} />
                <Row label="Email" value={customer.email} href={`mailto:${customer.email}`} />
                <Row
                  label="Mobile"
                  value={customer.mobile}
                  href={customer.mobile ? `tel:${customer.mobile}` : null}
                />
                <Row label="Phone" value={customer.phone} href={customer.phone ? `tel:${customer.phone}` : null} />
              </div>

              <div className="bg-white border border-ink-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-ink-900 mb-3">Billing</h3>
                <Row label="GST number" value={customer.gstin} />
                <Row label="Current plan" value={customer.planName} />
                <Row label="Active since" value={dateTime(customer.planActivatedAt)} />
                <Row label="Paid via" value={customer.planProvider} />
                <Row label="Renews" value={customer.renewsAt ? dateTime(customer.renewsAt) : null} />
                <Row
                  label="Total paid"
                  value={customer.billing?.totalPaidPaise ? money(customer.billing.totalPaidPaise) : null}
                />
                <Row label="Last payment" value={dateTime(customer.billing?.lastPaymentAt)} />

                {data.planHistory.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-ink-100">
                    <p className="text-xs text-ink-500 mb-2">Plan history</p>
                    <ul className="space-y-1.5">
                      {[...data.planHistory].reverse().slice(0, 6).map((h, i) => (
                        <li key={i} className="text-xs text-ink-600 flex items-baseline justify-between gap-3">
                          <span>
                            <span className="text-ink-400">{h.from}</span>
                            {' → '}
                            <span className="font-medium text-ink-800">{h.to}</span>
                          </span>
                          <span className="text-ink-400 flex-shrink-0">
                            {new Date(h.at).toLocaleDateString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Every payment this customer has made. The ledger, not a
              projection - this is what actually cleared.

              `payments` is absent entirely on an API that predates the ledger,
              so it is normalised to an empty one rather than read blind: this
              panel losing a section is acceptable, white-screening on an
              operator mid-support-call is not. */}
          <div className="bg-white border border-ink-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-ink-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-ink-900">Payments</h3>
                <p className="text-xs text-ink-500 mt-0.5">
                  {payments.total > 0
                    ? `${money(payments.collectedPaise)} collected across ${payments.total} invoice${payments.total === 1 ? '' : 's'}`
                    : 'No payment has been captured on this account'}
                </p>
              </div>
              <Link to={`/admin/payments?q=${encodeURIComponent(customer.email)}`} className="text-xs text-cobalt-600 hover:underline">
                Open in payments →
              </Link>
            </div>

            {payments.total === 0 ? (
              <p className="px-5 py-8 text-sm text-ink-500 text-center">
                This customer is on the free plan or has not paid yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="bg-ink-50/60 border-b border-ink-200">
                    <th className="px-5 py-2 text-left text-xs font-medium text-ink-500 uppercase tracking-wide">Invoice</th>
                    <th className="px-5 py-2 text-left text-xs font-medium text-ink-500 uppercase tracking-wide">Plan</th>
                    <th className="px-5 py-2 text-left text-xs font-medium text-ink-500 uppercase tracking-wide">Period</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Amount</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Date</th>
                    <th className="px-5 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {payments.data.map(payment => (
                    <tr key={payment.id} className="border-b border-ink-100 last:border-0">
                      <td className="px-5 py-2.5 font-mono text-xs text-ink-900">{payment.id}</td>
                      <td className="px-5 py-2.5 text-ink-700">{payment.planName || payment.plan}</td>
                      <td className="px-5 py-2.5 text-xs text-ink-500 whitespace-nowrap">
                        {shortDate(payment.periodStart)} – {shortDate(payment.periodEnd)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-semibold text-ink-900 tabular-nums">
                        {payment.amountDisplay}
                      </td>
                      <td className="px-5 py-2.5 text-right text-xs text-ink-500 whitespace-nowrap">
                        {shortDate(payment.issuedAt)}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <button
                          onClick={() => downloadInvoice(payment.id)}
                          disabled={downloading === payment.id}
                          className="rounded-lg border border-ink-200 px-2.5 py-1 text-xs text-ink-600 hover:border-cobalt-300 hover:text-cobalt-700 disabled:opacity-50 transition-colors"
                        >
                          {downloading === payment.id ? 'Preparing…' : 'PDF'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>

          {/* What they have built. Counts only - no candidate identities. */}
          <div className="bg-white border border-ink-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-ink-200">
              <h3 className="text-sm font-semibold text-ink-900">Recent assessments</h3>
              <p className="text-xs text-ink-500 mt-0.5">
                Titles and counts only - candidate details belong to the customer
              </p>
            </div>

            {data.recentAssessments.length === 0 ? (
              <p className="px-5 py-8 text-sm text-ink-500 text-center">
                This customer has not created an assessment yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                <thead>
                  <tr className="bg-ink-50/60 border-b border-ink-200">
                    <th className="px-5 py-2 text-left text-xs font-medium text-ink-500 uppercase tracking-wide">Position</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Skills</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Candidates</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentAssessments.map(a => (
                    <tr key={a.id} className="border-b border-ink-100 last:border-0">
                      <td className="px-5 py-2.5 text-ink-800">{a.position}</td>
                      <td className="px-5 py-2.5 text-right text-ink-600 tabular-nums">{a.topicCount}</td>
                      <td className="px-5 py-2.5 text-right text-ink-600 tabular-nums">
                        {a.completedCount}/{a.sessionCount}
                      </td>
                      <td className="px-5 py-2.5 text-right text-ink-500 whitespace-nowrap">
                        {new Date(a.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      )}
    </AdminShell>
  );
}
