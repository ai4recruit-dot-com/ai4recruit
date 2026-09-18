// The one place the product explains a restricted account.
//
// Before this, deactivation was invisible until something failed: the sign-in
// was simply refused, or a button 403'd without saying which of the several
// possible reasons applied. A restricted account now reads the same sentence
// on every screen, next to the two things that resolve it - Billing, and a
// human.
//
// Both components render nothing at all for a healthy account, so they are
// safe to drop in unconditionally.

import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { useAccountStatus, openSupport } from '../../lib/accountStatus.js';
import { AlertIcon, CardIcon, ChatIcon, ClockIcon } from '../ui/index.jsx';

function formatDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// "Read-only" is a vague phrase, so both halves of the boundary are spelled
// out rather than left to be discovered by clicking.
const STILL_ALLOWED = [
  'Open your assessments, pipelines and candidate reports',
  'Download reports and the AI disclosure PDF',
  'View invoices, renew, or change plan',
];

const BLOCKED = [
  'Creating an assessment, or adding a topic to one',
  'Inviting a candidate',
  'Generating an interview link or an offer',
];

/**
 * Full-width banner for the top of a recruiter screen. Three states, in order
 * of urgency: deactivated (read-only, with the way out), in grace (expired but
 * still working, with the deadline), healthy (nothing).
 */
export default function AccountStatusBanner({ className = '' }) {
  const status = useAccountStatus();

  if (status.readOnly) {
    return (
      <section
        role="status"
        className={`overflow-hidden rounded-card border border-fail-100 bg-fail-50 ${className}`}
      >
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex-shrink-0 text-fail-600" aria-hidden="true"><AlertIcon /></span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-fail-700">{status.title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-fail-700/90 text-pretty">
                {/* The server's own sentence first - it knows the exact reason. */}
                {status.message || status.nextStep}
              </p>
              <p className="mt-2 text-sm text-fail-700/90 text-pretty">
                Your account is <strong>read-only</strong>. Nothing has been deleted and nothing has
                been cancelled - you can still open and download everything.
                {status.daysOverdue > 0
                  && ` Payment is ${status.daysOverdue} day${status.daysOverdue === 1 ? '' : 's'} overdue.`}
              </p>
            </div>
          </div>

          <div className="grid gap-4 border-t border-fail-100 pt-4 sm:grid-cols-2">
            <div>
              <p className="font-mono text-2xs uppercase tracking-eyebrow text-fail-700/70">Still available</p>
              <ul className="mt-2 space-y-1">
                {STILL_ALLOWED.map(item => (
                  <li key={item} className="flex gap-2 text-sm text-fail-700/90">
                    <span aria-hidden="true">&#10003;</span>
                    <span className="text-pretty">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-mono text-2xs uppercase tracking-eyebrow text-fail-700/70">Paused until reactivation</p>
              <ul className="mt-2 space-y-1">
                {BLOCKED.map(item => (
                  <li key={item} className="flex gap-2 text-sm text-fail-700/90">
                    <span aria-hidden="true">&#10007;</span>
                    <span className="text-pretty">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-fail-100 pt-4 sm:flex-row sm:items-center">
            <Link to="/recruiter/billing" className="btn-primary w-full sm:w-auto">
              <CardIcon /> Go to Billing
            </Link>
            <button type="button" onClick={openSupport} className="btn-secondary w-full sm:w-auto">
              <ChatIcon /> Get help
            </button>
            {/* Paying does not lift the lock by itself. Saying so here is the
                difference between a resolved problem and a support ticket. */}
            <p className="text-xs text-fail-700/80 sm:ml-1">
              Reactivation is done by our team - write to{' '}
              <a href={`mailto:${brand.supportEmail}`} className="font-medium underline">
                {brand.supportEmail}
              </a>{' '}
              once payment is through.
            </p>
          </div>
        </div>
      </section>
    );
  }

  // Expired but inside the grace window: everything still works, and saying so
  // now is the only chance to avoid the banner above.
  if (status.inGrace) {
    const deadline = formatDate(status.graceEndsAt);
    return (
      <section
        role="status"
        className={`flex flex-col gap-3 rounded-card border border-warn-100 bg-warn-50 p-4 sm:flex-row sm:items-center ${className}`}
      >
        <span className="flex-shrink-0 text-warn-700" aria-hidden="true"><ClockIcon /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-warn-700">Your subscription has expired</p>
          <p className="mt-0.5 text-sm text-warn-700/90 text-pretty">
            Everything still works for now.
            {deadline
              ? ` Renew by ${deadline} to keep it that way - after that the account becomes read-only.`
              : ' Renew to keep the account out of read-only mode.'}
          </p>
        </div>
        <Link to="/recruiter/billing" className="btn-primary w-full flex-shrink-0 sm:w-auto">
          <CardIcon /> Renew now
        </Link>
      </section>
    );
  }

  return null;
}

/**
 * The compact form, for placing directly above a form or an action a restricted
 * account cannot use. Names the blocked action, so it reads as an answer to
 * what the person was about to do rather than as a repeat of the banner.
 */
export function ReadOnlyNotice({ action = 'This action', className = '' }) {
  const status = useAccountStatus();
  if (!status.readOnly) return null;

  return (
    <div
      role="status"
      className={`flex flex-col gap-3 rounded-card border border-fail-100 bg-fail-50 p-4 sm:flex-row sm:items-center ${className}`}
    >
      <span className="flex-shrink-0 text-fail-600" aria-hidden="true"><AlertIcon /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fail-700">
          {action} is paused while this account is deactivated
        </p>
        <p className="mt-0.5 text-sm text-fail-700/90 text-pretty">
          {status.reason === 'payment_overdue'
            ? 'Settle the outstanding invoice from Billing, then ask us to reactivate the account.'
            : 'Contact support to have the account reactivated.'}{' '}
          Everything already here stays readable.
        </p>
      </div>
      <div className="flex flex-shrink-0 flex-col gap-2 sm:flex-row">
        <Link to="/recruiter/billing" className="btn-secondary btn-sm w-full sm:w-auto">Billing</Link>
        <button type="button" onClick={openSupport} className="btn-secondary btn-sm w-full sm:w-auto">
          Get help
        </button>
      </div>
    </div>
  );
}
