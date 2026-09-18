// How much of the free trial is left, on every recruiter screen.
//
// A trial that ends without warning feels like the product broke. The point of
// this strip is that the day it runs out should be the least surprising thing
// that happens all week — so it is present from day one, it counts down, and
// it changes tone as the end approaches rather than appearing only once it is
// too late to act.
//
// After the trial has ended the message changes completely, and the thing it
// leads with is that nothing was deleted. Somebody whose trial expires and
// whose first thought is "where did my candidates go" does not come back to
// buy a plan.

import { Link } from 'react-router-dom';
import { useTrial } from '../../lib/planFeatures.js';

export default function TrialBanner() {
  const trial = useTrial();

  // Paying customers, and accounts from before trials existed, see nothing.
  if (!trial?.applies) return null;

  if (trial.expired) {
    const refused = trial.reason === 'refused';
    return (
      <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900">
              {refused ? 'This account has no free trial' : 'Your free trial has ended'}
            </p>
            <p className="mt-0.5 text-sm text-amber-800">
              {refused
                ? 'A trial has already been used from this email, device or network. '
                  + 'Choose a plan to start creating assessments.'
                : 'Nothing has been deleted — every assessment, result and report is still here and still '
                  + 'readable. Choose a plan to start creating again.'}
            </p>
          </div>
          <Link to="/pricing" className="btn-primary btn-sm flex-shrink-0">See plans</Link>
        </div>
      </div>
    );
  }

  // The last day is worth saying differently from the first.
  const urgent = trial.daysRemaining <= 1;
  const used = Math.max(0, trial.daysTotal - trial.daysRemaining);

  return (
    <div
      className={`mb-5 rounded-xl border px-4 py-3 ${
        urgent ? 'border-amber-200 bg-amber-50' : 'border-cobalt-100 bg-cobalt-50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold ${urgent ? 'text-amber-900' : 'text-cobalt-900'}`}>
            {trial.daysRemaining === 1
              ? 'Last day of your free trial'
              : `${trial.daysRemaining} days left in your free trial`}
          </p>
          <p className={`mt-0.5 text-sm ${urgent ? 'text-amber-800' : 'text-cobalt-800'}`}>
            Unlimited assessments and 10 candidate invitations. Choose a plan any time - you keep everything
            you have made.
          </p>

          {/* A bar rather than only a number: five days is short enough that
              seeing the shape of it lands faster than reading it. */}
          <div
            className={`mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full ${
              urgent ? 'bg-amber-200' : 'bg-cobalt-100'
            }`}
            role="img"
            aria-label={`Day ${used + 1} of ${trial.daysTotal}`}
          >
            <div
              className={`h-full rounded-full ${urgent ? 'bg-amber-500' : 'bg-cobalt-500'}`}
              style={{ width: `${Math.min(100, Math.round((used / trial.daysTotal) * 100))}%` }}
            />
          </div>
        </div>

        <Link
          to="/pricing"
          className={`btn-sm flex-shrink-0 ${urgent ? 'btn-primary' : 'btn-secondary'}`}
        >
          {urgent ? 'Choose a plan' : 'See plans'}
        </Link>
      </div>
    </div>
  );
}
