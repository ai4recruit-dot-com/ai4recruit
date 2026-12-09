// The candidate's scored report, as an email.
//
// Same reason as the invitation: built from the route for one candidate and
// from the background job for five hundred, so the wording lives in one place
// rather than in two that quietly diverge.
//
// The PDF is attached by the caller — the job renders it, and the render is
// the slow half.

import { emailShell } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { scoreSummary } from '../domain/assessment/competency.js';

export function buildReportEmail(assessment, session, recruiterName, recruiterEmail) {
  // The weighted score when the recruiter set weightages, as in the PDF.
  const summary = scoreSummary(assessment, session);
  const scored = Math.round(summary.headlinePct);

  return {
    subject: `Your assessment report - ${assessment.position}`,
    // Replies reach the person who sent it, not a no-reply address.
    replyTo: recruiterEmail,
    html: emailShell(`
      <h2 style="margin-top:0">Your assessment report</h2>
      <p>Hi ${escapeHtml(session.candidateName || 'there')},</p>
      <p>Thank you for completing the <strong>${escapeHtml(assessment.position)}</strong> assessment.
         Your report is attached as a PDF.</p>
      <p style="font-size:15px">You scored <strong>${scored}%</strong>
         ${summary.weighted ? '(weighted by skill)' : `(${session.totalScore} of ${session.totalPossible})`}.</p>
      <p style="color:#6b7280;font-size:13px">
        This report was sent by ${escapeHtml(recruiterName)}. Reply to this email if you have any questions
        about it.
      </p>
    `),
  };
}
