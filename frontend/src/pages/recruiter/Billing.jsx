import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../../components/recruiter/AppShell.jsx';
import { billingAPI, errorMessage } from '../../api.js';
import { useSeo } from '../../lib/seo.js';
import {
  Card, CardHeader, Button, Badge, Alert, EmptyState, Skeleton, Modal,
  FileTextIcon, ArrowRightIcon, ClockIcon, AlertIcon, CheckIcon, CardIcon,
} from '../../components/ui/index.jsx';
import { useToast } from '../../lib/toast.jsx';

/*
 * Billing.
 *
 * Two things a paying customer needs and previously had nowhere to find: when
 * the subscription runs out, and copies of the invoices. Both matter more than
 * usual here, because a plan that lapses is not a soft downgrade - after the
 * grace period the account is deactivated and only an operator can reopen it.
 * So the renewal date is stated plainly, and what happens if it passes is
 * stated with it.
 */

const money = (paise, currency = 'INR') =>
  currency === 'INR'
    ? `₹${((Number(paise) || 0) / 100).toLocaleString('en-IN')}`
    : `${currency} ${((Number(paise) || 0) / 100).toLocaleString()}`;

const longDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '-';

const shortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

/**
 * The renewal banner. Its tone is the deadline: quiet while there is time,
 * amber inside the last week, red once the plan has actually lapsed.
 */
function RenewalNotice({ subscription }) {
  if (!subscription?.renewsAt) return null;

  const { daysRemaining, expired, inGrace, graceEndsAt, renewsAt, graceDays } = subscription;

  if (expired) {
    return (
      <Alert tone={inGrace ? 'warn' : 'error'} title={inGrace ? 'Your plan has lapsed' : 'Payment overdue'}>
        <p className="text-pretty">
          {inGrace ? (
            <>
              The subscription expired on <strong>{longDate(renewsAt)}</strong>. Everything still works until{' '}
              <strong>{longDate(graceEndsAt)}</strong> - after that the account becomes read-only: readable and
              payable, but nothing new can be created until an administrator reactivates it.
            </>
          ) : (
            <>
              This account is past its {graceDays}-day grace period, so it is now <strong>read-only</strong>:
              you can still open everything and settle the invoice, but new assessments, invitations and
              interview links are paused. Pay below, then ask us to reactivate it.
            </>
          )}
        </p>
        <Link to="/pricing" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium underline">
          {expired && !inGrace ? 'Pay now' : 'Renew now'} <ArrowRightIcon />
        </Link>
      </Alert>
    );
  }

  if (daysRemaining !== null && daysRemaining <= 7 && subscription.autopay?.live) {
    return (
      <Alert tone="info" title={daysRemaining <= 1 ? 'Autopay renews tomorrow' : `Autopay renews in ${daysRemaining} days`}>
        <p className="text-pretty">
          Your plan renews by itself on <strong>{longDate(renewsAt)}</strong> - nothing to do.
        </p>
      </Alert>
    );
  }

  if (daysRemaining !== null && daysRemaining <= 7) {
    return (
      <Alert tone="warn" title={daysRemaining <= 1 ? 'Renews tomorrow' : `Renews in ${daysRemaining} days`}>
        <p className="text-pretty">
          Your next payment is due on <strong>{longDate(renewsAt)}</strong>. If it is not made, the plan lapses
          and the account is deactivated after {graceDays} days.
        </p>
      </Alert>
    );
  }

  return null;
}

const AUTOPAY_LABEL = {
  active: ['green', 'On'],
  authenticated: ['green', 'On'],
  pending: ['yellow', 'Retrying payment'],
  halted: ['red', 'Payment failed'],
  cancelled: ['neutral', 'Cancelled'],
  completed: ['neutral', 'Ended'],
};

/**
 * Autopay: whether the next month is charged by itself, and the way to stop
 * it. Cancelling never shortens what was paid for - the confirm says so,
 * because that is the question everyone has before pressing it.
 */
function AutopayCard({ subscription, onChanged }) {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const autopay = subscription?.autopay;
  if (!autopay) return null;

  const [tone, label] = AUTOPAY_LABEL[autopay.status] || ['neutral', autopay.status];

  async function cancel() {
    setBusy(true);
    try {
      const result = await billingAPI.cancelAutopay();
      toast.success(result.message || 'Autopay cancelled.');
      setConfirming(false);
      onChanged?.(result.subscription);
    } catch (err) {
      toast.error(errorMessage(err, 'Autopay could not be cancelled. Try again or contact support.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Autopay"
        description="Your plan is charged automatically every month through Razorpay."
        action={<Badge tone={tone}>{label}</Badge>}
      />

      <p className="mt-4 flex items-start gap-2 text-sm text-ink-700">
        <CardIcon className="mt-0.5 flex-shrink-0 text-ink-400" />
        <span>
          {autopay.live ? (
            <>Next charge on <strong>{longDate(autopay.nextChargeAt)}</strong>. Cancel any time - you keep the plan until the end of the month you have paid for.</>
          ) : autopay.status === 'halted' ? (
            <>The last automatic payment failed and autopay has stopped. Your plan is paid up until <strong>{longDate(autopay.accessUntil)}</strong> - pay before then to keep it running.</>
          ) : (
            <>Autopay was cancelled{autopay.cancelledAt ? ` on ${longDate(autopay.cancelledAt)}` : ''}. Nothing more will be charged. Your plan works until <strong>{longDate(autopay.accessUntil)}</strong>; after that the account becomes read-only unless you pay again.</>
          )}
        </span>
      </p>

      {autopay.live ? (
        <div className="mt-4 border-t border-ink-100 pt-4">
          <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>Cancel autopay</Button>
        </div>
      ) : (
        <div className="mt-4 border-t border-ink-100 pt-4">
          <Link to="/pricing" className="btn-primary btn-sm">Turn autopay back on <ArrowRightIcon /></Link>
        </div>
      )}

      {confirming && (
        <Modal
          title="Cancel autopay?"
          onClose={() => !busy && setConfirming(false)}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirming(false)} disabled={busy}>Keep autopay</button>
              <Button variant="danger" size="sm" loading={busy} onClick={cancel}>Cancel autopay</Button>
            </>
          }
        >
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-700">
            <li>Nothing more will be charged.</li>
            <li>Your plan keeps working until <strong>{longDate(autopay.accessUntil)}</strong> - the period already paid for.</li>
            <li>After that date the account becomes <strong>read-only</strong> until you pay again: you can still sign in and read everything, but cannot create assessments or invite candidates.</li>
            <li>We will email you a confirmation.</li>
          </ul>
        </Modal>
      )}
    </Card>
  );
}

export default function Billing() {
  const [plan, setPlan] = useState(null);
  const [invoices, setInvoices] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(null);

  useSeo({ title: 'Billing', description: 'Your plan, renewal date and invoices.', noindex: true });

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      billingAPI.getPlan().catch(err => { throw err; }),
      // An account with no payments yet is the common case, not an error, so a
      // failed invoice read must not take the whole page down with it.
      billingAPI.listInvoices().catch(() => ({ data: [], total: 0, totalPaidPaise: 0 })),
    ])
      .then(([planData, invoiceData]) => {
        if (cancelled) return;
        setPlan(planData);
        setInvoices(invoiceData);
      })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load your billing details.')); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, []);

  async function download(id) {
    setDownloading(id);
    try {
      await billingAPI.downloadInvoice(id);
    } catch (err) {
      setError(errorMessage(err, 'Could not download that invoice.'));
    } finally {
      setDownloading(null);
    }
  }

  const subscription = plan?.subscription;
  const rows = invoices?.data || [];

  return (
    <AppShell
      title="Billing"
      description="Your plan, renewal date and invoices"
      actions={<Link to="/pricing" className="btn-secondary btn-sm">View plans</Link>}
    >
      {error && <Alert tone="error" className="mb-6">{error}</Alert>}

      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-32 rounded-card" />
          <Skeleton className="h-64 rounded-card" />
        </div>
      ) : (
        <div className="space-y-6">
          {subscription && <RenewalNotice subscription={subscription} />}

          {/* Current plan */}
          <Card>
            <CardHeader
              title="Current plan"
              description={plan?.planName ? `You are on ${plan.planName}.` : undefined}
              action={
                plan?.plan === 'free'
                  ? <Link to="/pricing" className="btn-primary btn-sm">Upgrade <ArrowRightIcon /></Link>
                  : subscription?.accountActive === false
                    ? <Link to="/pricing" className="btn-primary btn-sm">Pay now <ArrowRightIcon /></Link>
                    : subscription?.expired
                      ? <Link to="/pricing" className="btn-primary btn-sm">Renew <ArrowRightIcon /></Link>
                      : <Badge tone="green"><CheckIcon /> Active</Badge>
              }
            />

            <dl className="mt-5 grid gap-5 sm:grid-cols-3">
              <div>
                <dt className="eyebrow">Plan</dt>
                <dd className="mt-1 font-display text-lg font-semibold text-ink-900">
                  {plan?.planName || 'Starter'}
                </dd>
              </div>
              <div>
                <dt className="eyebrow">Renews</dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm text-ink-800">
                  {subscription?.renewsAt ? (
                    <>
                      <ClockIcon className={subscription.expired ? 'text-fail-500' : 'text-ink-400'} />
                      <span className={subscription.expired ? 'font-medium text-fail-700' : undefined}>
                        {longDate(subscription.renewsAt)}
                      </span>
                      {subscription.expired ? (
                        <span className="text-fail-700">
                          · expired{subscription.daysOverdue > 0 ? ` ${subscription.daysOverdue}d ago` : ''}
                        </span>
                      ) : subscription.daysRemaining !== null && subscription.daysRemaining >= 0 ? (
                        <span className="text-ink-400">· in {subscription.daysRemaining}d</span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-ink-400">Not applicable on this plan</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="eyebrow">Paid to date</dt>
                <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-ink-900">
                  {money(invoices?.totalPaidPaise || 0)}
                </dd>
              </div>
            </dl>

            {/* Said once, here, rather than discovered at the login screen. */}
            {subscription?.renewsAt && (
              <p className="mt-5 flex items-start gap-2 border-t border-ink-100 pt-4 text-xs leading-relaxed text-ink-500">
                <AlertIcon className="mt-0.5 flex-shrink-0 text-ink-400" />
                <span>
                  {subscription.autopay?.live && 'Autopay renews this plan by itself. '}
                  If a renewal is not paid, the plan expires and a {subscription.graceDays}-day grace period
                  begins. After it the account becomes read-only: you can still sign in, read everything and
                  pay, but creating assessments, invitations and interview links stops until an administrator
                  reactivates it.
                </span>
              </p>
            )}
          </Card>

          <AutopayCard
            subscription={subscription}
            onChanged={(next) => setPlan(prev => ({ ...(prev || {}), subscription: next || prev?.subscription }))}
          />

          {/* Invoices */}
          <Card padded={false}>
            <div className="border-b border-ink-100 px-5 py-4">
              <CardHeader
                title="Invoices"
                description="Emailed automatically on every payment. Download a copy any time."
              />
            </div>

            {rows.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No invoices yet"
                  description="An invoice appears here, and lands in your inbox as a PDF, the moment a payment goes through."
                  action={<Link to="/pricing" className="btn-primary">See plans <ArrowRightIcon /></Link>}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[42rem] text-sm">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60">
                      <th className="px-5 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-ink-500">Invoice</th>
                      <th className="px-5 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-ink-500">Plan</th>
                      <th className="px-5 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-ink-500">Period</th>
                      <th className="px-5 py-2.5 text-right text-xs font-medium uppercase tracking-wide text-ink-500">Amount</th>
                      <th className="px-5 py-2.5 text-right text-xs font-medium uppercase tracking-wide text-ink-500">Date</th>
                      <th className="px-5 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(invoice => (
                      <tr key={invoice.id} className="border-b border-ink-100 last:border-0">
                        <td className="px-5 py-3 font-mono text-xs font-medium text-ink-900">{invoice.id}</td>
                        <td className="px-5 py-3 text-ink-700">{invoice.line?.planName || invoice.line?.plan}</td>
                        <td className="whitespace-nowrap px-5 py-3 text-xs text-ink-500">
                          {shortDate(invoice.period?.start)} – {shortDate(invoice.period?.end)}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink-900">
                          {invoice.amountDisplay || money(invoice.amount, invoice.currency)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right text-xs text-ink-500">
                          {shortDate(invoice.issuedAt)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={downloading === invoice.id}
                            onClick={() => download(invoice.id)}
                          >
                            <FileTextIcon /> PDF
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Plan history, when there is one worth showing. */}
          {plan?.planHistory?.length > 0 && (
            <Card>
              <CardHeader title="Plan history" description="Every change to this account's plan." />
              <ul className="mt-4 space-y-2">
                {[...plan.planHistory].reverse().slice(0, 10).map((entry, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-4 border-b border-ink-100 py-2 text-sm last:border-0">
                    <span className="text-ink-700">
                      <span className="text-ink-400">{entry.from}</span> → <span className="font-medium">{entry.to}</span>
                      {entry.provider && <span className="ml-2 text-xs text-ink-400">via {entry.provider}</span>}
                    </span>
                    <span className="flex-shrink-0 text-xs text-ink-400">{shortDate(entry.at)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </AppShell>
  );
}
