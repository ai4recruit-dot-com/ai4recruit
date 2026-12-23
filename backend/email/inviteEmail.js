// The assessment invitation.
//
// Lifted out of the route because it is now built from two places: the route,
// for a single invite, and the background job, for five hundred. Two copies of
// an email template drift, and the copy that drifts is always the one nobody
// reads before it goes out.
//
// This builds the message and returns it. It does not send — the caller
// decides whether that is one call or a batch of fifty.

import { emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { primaryFrontendUrl } from '../config/env.js';
import { smartLink } from '../config/appLinks.js';
import { frontendUrlFor, hasLiveDeployment } from '../domain/deployments/deployments.js';

/**
 * A short "what to expect" block, built from the assessment's real shape so
 * the candidate knows before they click whether they need a webcam and how
 * long to set aside.
 */
export function assessmentBrief(assessment) {
  const topics = Array.isArray(assessment.topics) ? assessment.topics : [];
  const countOf = t =>
    Array.isArray(t.caseSets) ? (t.caseSets[0]?.length || 0)
      : Array.isArray(t.questionSets) ? (t.questionSets[0]?.length || 0)
      : Array.isArray(t.challengeSets) ? (t.challengeSets[0]?.length || 0)
        : (t.questions?.length ?? t.challenges?.length ?? 0);

  const mcq = topics.filter(t => (t.type || 'mcq') === 'mcq');
  const code = topics.filter(t => t.type === 'code');
  const written = topics.filter(t => t.type === 'written');
  const cases = topics.filter(t => t.type === 'case');
  const mcqCount = mcq.reduce((n, t) => n + countOf(t), 0);
  const codeCount = code.reduce((n, t) => n + countOf(t), 0);
  const writtenCount = written.reduce((n, t) => n + countOf(t), 0);
  const caseCount = cases.reduce((n, t) => n + countOf(t), 0);
  const seconds =
    [...mcq, ...written].reduce((n, t) => n + (t.timePerQuestion || 0) * countOf(t), 0) +
    [...code, ...cases].reduce((n, t) => n + (t.timeLimit || 0), 0);

  const parts = [];
  if (mcqCount) parts.push(`${mcqCount} multiple-choice question${mcqCount === 1 ? '' : 's'}`);
  if (codeCount) parts.push(`${codeCount} coding challenge${codeCount === 1 ? '' : 's'}`);
  if (writtenCount) parts.push(`${writtenCount} essay question${writtenCount === 1 ? '' : 's'}`);
  if (caseCount) parts.push(`${caseCount} case stud${caseCount === 1 ? 'y' : 'ies'}`);

  const rows = [
    ['Format', parts.join(' and ') || 'Technical assessment'],
    ['Topics', topics.map(t => escapeHtml(t.name)).join(', ') || '-'],
    ['Time needed', seconds >= 3600
      ? `about ${Math.floor(seconds / 3600)} hr ${Math.round((seconds % 3600) / 60)} min`
      : `about ${Math.max(1, Math.ceil(seconds / 60))} min`],
    ['Proctoring', assessment.cameraEnabled !== false
      ? 'Webcam and microphone required - take it alone in a quiet room. Snapshots, talking and tab-switching are flagged'
      : 'No webcam needed - tab-switching and copy/paste are recorded'],
    ['Attempts', 'One only - you cannot restart once you begin'],
  ];

  return `<table style="border-collapse:collapse;font-size:14px;margin:16px 0">${rows
    .map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;white-space:nowrap">${k}</td><td style="padding:4px 0;color:#14181f">${v}</td></tr>`)
    .join('')}</table>`;
}

/**
 * The sitting time, spelled out.
 *
 * A scheduled assessment that does not say when it opens is a link that simply
 * does not work when the candidate tries it, so this is not decoration.
 */
export function windowNotice(assessment) {
  const w = assessment.window;
  if (!w?.opensAt || !w?.closesAt) return '';

  const fmt = (iso) => new Date(iso).toLocaleString('en-US', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });

  return `
    <div style="border:1px solid #fde68a;background:#fffbeb;border-radius:8px;padding:12px 14px;margin:16px 0">
      <p style="margin:0 0 4px;font-weight:600;color:#92400e">This assessment is open for a set time only</p>
      <p style="margin:0;color:#92400e;font-size:14px">
        Opens ${escapeHtml(fmt(w.opensAt))}<br>
        Closes ${escapeHtml(fmt(w.closesAt))}
      </p>
      <p style="margin:8px 0 0;color:#92400e;font-size:13px">
        You must start and finish inside this window. Anything you have submitted when it closes is saved and scored.
      </p>
    </div>`;
}

/** The message itself: { subject, html }. The caller sends it. */
export function buildInviteEmail(assessment, invite, recruiterName) {
  // The candidate may open this on a phone with the app installed, so the
  // emailed URL is the smart link: it offers the app and falls back to the
  // website. With deep links switched off smartLink() returns the plain web
  // URL, which is exactly what this line used to be.
  //
  // A recruiter with a live client domain (e.g. www.example.com/campus-recruit)
  // sends links on that domain instead, so the candidate never leaves the
  // client's site. Those skip the app chooser: it lives on our host only.
  const onClientDomain = hasLiveDeployment(assessment.recruiterId);
  const site = onClientDomain ? frontendUrlFor(assessment.recruiterId) : primaryFrontendUrl;
  const webLink = `${site}/assess/${assessment.id}`;
  const link = onClientDomain ? webLink : smartLink(`/assess/${assessment.id}`);

  // A later round says so, so a shortlisted candidate knows this is the next step.
  const roundNo = Number(assessment.round?.number) > 1 ? Number(assessment.round.number) : null;

  return {
    subject: roundNo
      ? `Round ${roundNo}: you've been invited to the next assessment - ${assessment.position}`
      : `You've been invited to complete an assessment - ${assessment.position}`,
    html: emailShell(`
      <h2 style="margin-top:0">${roundNo ? `Round ${roundNo} Assessment Invitation` : 'Assessment Invitation'}</h2>
      <p>Hi ${escapeHtml(invite.candidateName)},</p>
      <p>You've been invited by <strong>${escapeHtml(recruiterName)}</strong> to complete a technical assessment for the <strong>${escapeHtml(assessment.position)}</strong> role.</p>
      ${assessmentBrief(assessment)}
      ${windowNotice(assessment)}
      <p>Click below to begin. You'll verify your email with a one-time code before starting, and the full instructions are shown on the first page.</p>
      ${button(link, 'Start Assessment →')}
      <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${webLink}</p>
    `),
  };
}
