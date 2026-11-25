// How a queued send is going, while it goes.
//
// The thing this exists to prevent: a recruiter presses "invite 500
// candidates", the panel says nothing, and they have no idea whether it is
// working, stuck, or already finished. That was the old behaviour by accident
// — the request simply timed out — and it is the behaviour to avoid on
// purpose now that the work happens elsewhere.
//
// So: a count that moves, and at the end a list of exactly who did not get
// theirs. A number on its own ("12 failed") is not actionable; twelve email
// addresses are.

import { Alert } from '../ui/index.jsx';

export default function SendProgress({ job, error, noun = 'message' }) {
  if (error) {
    return (
      <Alert tone="warn" title="Lost track of this send">
        <p className="text-sm">{error}</p>
      </Alert>
    );
  }

  if (!job) return null;

  const { status, progress, result } = job;
  const total = progress?.total || 0;
  const done = progress?.done || 0;
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;

  if (status === 'queued' || status === 'running') {
    return (
      <div className="rounded-xl border border-cobalt-100 bg-cobalt-50 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cobalt-500 border-t-transparent" />
          <p className="text-sm font-medium text-cobalt-900">
            {status === 'queued'
              ? 'Queued — starting in a moment'
              : `Sending ${noun}s… ${done} of ${total}`}
          </p>
        </div>

        {total > 0 && (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-cobalt-100">
            <div className="h-full rounded-full bg-cobalt-500 transition-all" style={{ width: `${pct}%` }} />
          </div>
        )}

        <p className="mt-2 text-xs text-cobalt-800">
          You can leave this page — the send carries on without it.
        </p>
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <Alert tone="error" title={`The ${noun} send stopped`}>
        <p className="text-sm">{job.error || 'Something went wrong part-way through.'}</p>
        <p className="mt-1 text-sm">
          Anyone already sent will not be sent to twice — try again for the rest.
        </p>
      </Alert>
    );
  }

  // Done.
  const sent = result?.sent ?? 0;
  const failed = result?.failed ?? 0;
  const misses = (result?.recipients || []).filter(r => !r.sent);

  return (
    <Alert
      tone={failed ? 'warn' : 'success'}
      title={`${sent} ${noun}${sent === 1 ? '' : 's'} sent${failed ? `, ${failed} not` : ''}`}
    >
      {misses.length > 0 && (
        <div className="mt-2 space-y-1">
          <p className="text-sm">These did not go out:</p>
          {misses.map(r => (
            <p key={r.email} className="text-sm">
              {r.email} — {r.reason || 'not sent'}
            </p>
          ))}
        </div>
      )}
    </Alert>
  );
}
