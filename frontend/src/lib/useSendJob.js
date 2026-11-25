// Watching a queued send.
//
// Bulk invitations and bulk reports no longer finish inside the request that
// starts them — five hundred emails is minutes of work, and the browser gave
// up long before the server did. The route answers 202 with a job id; this
// polls it until it finishes and hands back something a panel can render.
//
// Polling rather than a socket: the app already opens one socket for interview
// rooms, and adding job events to it would mean a subscription, an auth check
// and a reconnect story for a screen somebody watches for two minutes. A GET
// every couple of seconds is less to get wrong.

import { useCallback, useEffect, useRef, useState } from 'react';
import { recruiterAPI } from '../api.js';

const POLL_MS = 2000;
// A send of five hundred takes a few minutes; this is well past that. If the
// job has not finished by now something is wrong, and saying so beats a
// spinner that never stops.
const GIVE_UP_AFTER_MS = 15 * 60 * 1000;

export function useSendJob(assessmentId) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const timer = useRef(null);
  const startedAt = useRef(0);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // Polling must not outlive the panel that started it.
  useEffect(() => stop, [stop]);

  const watch = useCallback((jobId) => {
    startedAt.current = Date.now();
    setError('');

    const poll = async () => {
      try {
        const next = await recruiterAPI.getJob(assessmentId, jobId);
        setJob(next);

        if (next.status === 'done' || next.status === 'failed') {
          stop();
          return;
        }

        if (Date.now() - startedAt.current > GIVE_UP_AFTER_MS) {
          stop();
          setError('This is taking much longer than expected. The send may still be running — '
            + 'reload the page in a few minutes to see where it got to.');
          return;
        }

        timer.current = setTimeout(poll, POLL_MS);
      } catch (err) {
        // A job that has expired, or a network blip. Either way there is
        // nothing useful to keep polling for.
        stop();
        setError(err.response?.data?.error
          || 'Lost track of that send. Reload the page to see where it got to.');
      }
    };

    poll();
  }, [assessmentId, stop]);

  const reset = useCallback(() => {
    stop();
    setJob(null);
    setError('');
  }, [stop]);

  return {
    job,
    error,
    watch,
    reset,
    running: !!job && (job.status === 'queued' || job.status === 'running'),
  };
}
