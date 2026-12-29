// How much of the trial is left, on every recruiter screen.
//
// A trial that ends without warning feels like the product broke. So this
// strip is present from the first hour, counts down in hours and in what may
// still be created, and changes tone as the end approaches rather than
// appearing only once it is too late to act.
//
// After the trial has ended the message changes completely, and the thing it
// leads with is that nothing was deleted: the account is read-only, not gone.

import { salesHref } from '../../config/brand.js';
import { useTrial } from '../../lib/planFeatures.js';
import { ClockIcon, MailIcon } from '../ui/index.jsx';

function timeLeft(hours) {
  if (hours === null || hours === undefined) return '';
  if (hours >= 24) {
    const d = Math.floor(hours / 24);
    const h = hours % 24;
    return h ? `${d}d ${h}h` : `${d}d`;
  }
  return `${hours}h`;
}

export default function TrialBanner() {
  const trial = useTrial();

  // Licensed customers, and accounts from before trials existed, see nothing.
  if (!trial?.applies) return null;

  if (trial.expired) {
    const refused = trial.reason === 'refused';
    return (
      <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900">
              {refused ? 'This account has no trial' : 'Your trial has ended'}
            </p>
            <p className="mt-0.5 text-sm text-amber-800">
              {refused
                ? 'A trial has already been used from this email, device or network. '
                  + 'Contact us for a licence to start creating assessments.'
                : 'Nothing has been deleted - every assessment, result and report is still here and still '
                  + 'readable. A licence for your company switches creating back on.'}
            </p>
          </div>
          <a href={salesHref} className="btn-primary btn-sm flex-shrink-0"><MailIcon /> Get a licence</a>
        </div>
      </div>
    );
  }

  const hoursTotal = trial.hoursTotal || 48;
  const hoursLeft = Math.max(0, trial.hoursRemaining ?? hoursTotal);
  const urgent = hoursLeft <= 12;
  const elapsed = Math.min(100, Math.round(((hoursTotal - hoursLeft) / hoursTotal) * 100));
  const roles = trial.roles;

  return (
    <div
      className={`mb-5 rounded-xl border px-4 py-3 ${
        urgent ? 'border-amber-200 bg-amber-50' : 'border-cobalt-100 bg-cobalt-50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className={`flex flex-wrap items-center gap-x-1.5 text-sm font-semibold ${urgent ? 'text-amber-900' : 'text-cobalt-900'}`}>
            <ClockIcon className="h-4 w-4" />
            {timeLeft(hoursLeft)} left in your {hoursTotal}-hour trial
            {roles && (
              <span className={`ml-1 font-normal ${urgent ? 'text-amber-800' : 'text-cobalt-800'}`}>
                · {roles.used} of {roles.limit} assessments{roles.jobs ? ` and ${roles.jobs.used} of ${roles.jobs.limit} jobs` : ''} used
              </span>
            )}
          </p>
          <p className={`mt-0.5 text-sm ${urgent ? 'text-amber-800' : 'text-cobalt-800'}`}>
            Every feature is switched on. When the trial ends the account becomes read-only - you keep everything
            you have made.
          </p>

          <div
            className={`mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full ${
              urgent ? 'bg-amber-200' : 'bg-cobalt-100'
            }`}
            role="img"
            aria-label={`${timeLeft(hoursLeft)} of ${hoursTotal} hours left`}
          >
            <div
              className={`h-full rounded-full ${urgent ? 'bg-amber-500' : 'bg-cobalt-500'}`}
              style={{ width: `${elapsed}%` }}
            />
          </div>
        </div>

        <a
          href={salesHref}
          className={`btn-sm flex-shrink-0 ${urgent ? 'btn-primary' : 'btn-secondary'}`}
        >
          <MailIcon /> Get a licence
        </a>
      </div>
    </div>
  );
}
