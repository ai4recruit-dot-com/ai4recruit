// The two long sends, moved out of the request that asks for them.
//
// Both used to run inside the recruiter's HTTP request, one recipient at a
// time. Five hundred invitations is four minutes of a connection no browser
// holds open, and five hundred reports is that plus five hundred PDF renders.
// The recruiter watched a spinner until something timed out, with no way to
// find out how far it had got.
//
// Now the route reserves the allowance, writes a job and answers immediately;
// this drains it. What each recipient got is recorded either way, so a partial
// failure names who to chase rather than leaving a number.

import { register } from './queue.js';
import { store } from '../data/store.js';
import { sendBatch, sendEachPaced } from '../services/mailer.js';
import { renderReportBuffer, reportFileName } from '../routes/report.js';

export const INVITE_JOB = 'invite-batch';
export const REPORT_JOB = 'report-batch';

/* ── Invitations ─────────────────────────────────────────────────────── */

register(INVITE_JOB, async ({ assessmentId, recruiterName, recruiterEmail, rows, period }, ctx) => {
  const assessment = await store.getAssessmentDoc(assessmentId);
  if (!assessment) throw new Error('That assessment no longer exists.');

  // Imported here rather than at the top: routes/recruiter.js imports this
  // module's queue registration indirectly, and pulling the whole route file
  // in at load time would be a cycle.
  const { buildInviteEmail } = await import('../email/inviteEmail.js');

  const invitedAt = new Date().toISOString();

  // The invite record is written before anything is sent. An invitation that
  // was emailed but never recorded would let the same person be invited twice;
  // one recorded but not emailed is visible and fixable.
  await store.addInvites(assessmentId, rows.map(row => ({
    candidateName: row.name,
    candidateEmail: row.email,
    invitedAt,
  })));

  ctx.progress({ total: rows.length, done: 0, sent: 0, failed: 0 });

  const messages = rows.map(row => ({
    to: row.email,
    ...buildInviteEmail(assessment, { candidateName: row.name }, recruiterName),
  }));

  // Fifty per call to the provider, paced under its rate limit.
  const results = await sendBatch(messages, {
    onProgress: (p) => ctx.progress({ ...p, done: p.sent + p.failed }),
  });

  const failed = results.filter(r => !r.sent).length;

  // Rows that never became an invitation give their allowance back. The
  // reservation covered the batch as planned, not as it turned out.
  if (failed && recruiterEmail) {
    await store.refundQuota(recruiterEmail, 'candidate', period, failed)
      .catch(e => console.error('[jobs] invite refund failed:', e.message));
  }

  return {
    sent: results.length - failed,
    failed,
    recipients: results.map(r => ({ email: r.to, sent: r.sent, reason: r.reason || null })),
  };
});

/* ── Reports ─────────────────────────────────────────────────────────── */

register(REPORT_JOB, async ({ assessmentId, sessionIds, recruiterEmail, recruiterName }, ctx) => {
  const assessment = await store.getAssessmentDoc(assessmentId);
  if (!assessment) throw new Error('That assessment no longer exists.');

  // Only the attempts asked for are read, not every one on the assessment.
  const chosen = (await Promise.all([...new Set(sessionIds)].map(sid => store.getSession(assessmentId, sid))))
    .filter(s => s && s.status === 'completed');

  ctx.progress({ total: chosen.length, done: 0, sent: 0, failed: 0 });

  const { buildReportEmail } = await import('../email/reportEmail.js');

  // A report carries its PDF, and the provider's batch endpoint does not take
  // attachments — so these go one at a time, still paced. The render is the
  // slow half anyway.
  const messages = [];
  const renderFailures = [];

  for (const session of chosen) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const pdf = await renderReportBuffer(assessment, session);
      messages.push({
        to: session.candidateEmail,
        sessionId: session.id,
        ...buildReportEmail(assessment, session, recruiterName, recruiterEmail),
        attachments: [{ filename: reportFileName(session), content: pdf }],
      });
    } catch (err) {
      renderFailures.push({ sessionId: session.id, email: session.candidateEmail, reason: err.message });
    }
  }

  const results = await sendEachPaced(messages, {
    onProgress: (p) => ctx.progress({ ...p, done: p.sent + p.failed + renderFailures.length }),
  });

  // Only the ones that actually went out are stamped, so a re-send after a
  // failure does not think it has already been done.
  for (let i = 0; i < results.length; i += 1) {
    if (!results[i].sent) continue;
    // eslint-disable-next-line no-await-in-loop
    await store.updateSession(assessmentId, messages[i].sessionId, (s) => {
      s.reportSentAt = new Date().toISOString();
      s.reportSentBy = recruiterEmail;
    }).catch(e => console.error('[jobs] could not stamp report send:', e.message));
  }

  const sent = results.filter(r => r.sent).length;

  return {
    sent,
    failed: results.length - sent + renderFailures.length,
    recipients: [
      ...results.map(r => ({ email: r.to, sent: r.sent, reason: r.reason || null })),
      ...renderFailures.map(f => ({ email: f.email, sent: false, reason: `report could not be rendered: ${f.reason}` })),
    ],
  };
});
