import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { store } from '../data/store.js';
import {
  requireAuth, signInterviewToken, requireInterviewToken, requireInterviewAccess,
} from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { asyncRoute, requireEmail, requireString, optionalString, optionalDate, escapeHtml } from '../shared/validate.js';
import { env } from '../config/env.js';
import { siteUrl } from '../data/tenant.js';
import { smartLink } from '../config/appLinks.js';
import { pageOf, wantsPage, textFilter } from '../shared/paging.js';

const router = Router();

// Link tokens outlive the appointment by a wide margin: interviews get moved,
// and a candidate clicking a link an hour late should reach the room rather
// than a dead end. The room itself is short-lived, which bounds the exposure.
const LINK_TTL = '30d';

/**
 * The origin a browser should open a WebSocket against.
 *
 * This has to come from the server, not from the bundle. The frontend reaches
 * the API through a same-origin `/api/*` rewrite, so it has no reliable way to
 * know the backend's real host - and a Vercel rewrite does not proxy
 * WebSockets, so the socket must dial the backend directly. The old client
 * fell back to `http://localhost:5000` whenever VITE_API_URL was unset, which
 * is why the interview room connected to nothing in production and both video
 * tiles stayed black.
 */
function realtimeOrigin(req) {
  if (env.publicApiUrl) return env.publicApiUrl.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return host ? `${proto}://${host}` : '';
}

/** The URL a participant opens, with its access token baked in. */
function participantLink(interview, participantRole, name, email) {
  const token = signInterviewToken({
    roomId: interview.roomId,
    interviewId: interview.id,
    participantRole,
    name,
    email,
    expiresIn: LINK_TTL,
  });
  const params = new URLSearchParams({ role: participantRole, name: name || participantRole, t: token });
  const path = `/interview/${interview.roomId}?${params}`;
  return {
    // What the email links to: the app when it is installed, the website when
    // it is not. Identical to the old value when deep links are switched off.
    url: smartLink(path),
    // The plain web URL, for the "paste this into your browser" line and for
    // anything that needs the destination itself rather than the chooser.
    webUrl: `${siteUrl()}${path}`,
    token,
  };
}

function formatSchedule(scheduledAt) {
  if (!scheduledAt) return null;
  return new Date(scheduledAt).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
}

// ── Create interview room ────────────────────────────────────────────────
router.post('/', requireAuth, asyncRoute(async (req, res) => {
  const candidateEmail = requireEmail(req.body.candidateEmail, 'candidate email');
  const candidateName = requireString(req.body.candidateName, 'Candidate name', { min: 2, max: 120 });
  const scheduledAt = optionalDate(req.body.scheduledAt, 'scheduledAt');
  const notes = optionalString(req.body.notes, 'Notes', { max: 4000 }) || '';
  const assessmentId = optionalString(req.body.assessmentId, 'assessmentId', { max: 64 });

  const interview = {
    id: uuidv4(),
    roomId: uuidv4(),
    recruiterId: req.user.email,
    recruiterName: req.user.name,
    candidateEmail,
    candidateName,
    assessmentId: assessmentId || null,
    scheduledAt,
    notes,
    status: 'scheduled',
    createdAt: new Date().toISOString(),
  };

  await store.saveInterview(interview);

  const candidate = participantLink(interview, 'candidate', candidateName, candidateEmail);
  const interviewer = participantLink(interview, 'interviewer', req.user.name, req.user.email);

  // Emails always go out - an unscheduled room is still a room someone needs a
  // link to. Previously nothing was sent unless scheduledAt was provided, so
  // an ad-hoc interview left the candidate with no way in.
  const when = formatSchedule(scheduledAt);
  const whenLine = when
    ? `on <strong>${escapeHtml(when)}</strong>`
    : 'as soon as you are both ready';

  await sendEmail({
    to: candidateEmail,
    subject: when
      ? `You've been invited to a live interview - ${when}`
      : `You've been invited to a live interview`,
    html: emailShell(`
      <h2 style="margin-top:0">Live Interview Invitation</h2>
      <p>Hi ${escapeHtml(candidateName)},</p>
      <p><strong>${escapeHtml(req.user.name)}</strong> has invited you to a live technical interview ${whenLine}.</p>
      <p>This link signs you straight into the room - there is no account to create and nothing to log into.</p>
      ${button(candidate.url, 'Join Interview →')}
      <p style="color:#6b7280;font-size:13px">The link is unique to you and grants access to this interview only. Please don't forward it.</p>
      <p style="color:#6b7280;font-size:13px">Allow camera and microphone access when your browser asks, or the other participant won't see or hear you.</p>
    `),
  }).catch(e => console.error('[interview] candidate email failed:', e.message));

  await sendEmail({
    to: req.user.email,
    subject: when
      ? `Interview scheduled with ${candidateName} - ${when}`
      : `Interview room ready for ${candidateName}`,
    html: emailShell(`
      <h2 style="margin-top:0">Interview Room Ready</h2>
      <p>Your interview with <strong>${escapeHtml(candidateName)}</strong> is set ${whenLine}.</p>
      ${button(interviewer.url, 'Open Interview Room →')}
      <p style="color:#6b7280;font-size:13px">The candidate invitation has been sent to ${escapeHtml(candidateEmail)}.</p>
    `),
  }).catch(e => console.error('[interview] recruiter email failed:', e.message));

  res.status(201).json({
    id: interview.id,
    roomId: interview.roomId,
    // The dashboard opens these itself, in the browser it is already in, so
    // they stay the direct web URLs - an app chooser there would be noise.
    candidateLink: candidate.webUrl,
    interviewerLink: interviewer.webUrl,
    // The one to forward. Same destination, but it offers the mobile app first
    // if the recipient has it installed.
    candidateShareLink: candidate.url,
  });
}));

// ── List / read / update (recruiter) ─────────────────────────────────────
router.get('/', requireAuth, asyncRoute(async (req, res) => {
  const interviews = await store.getInterviews(req.user.email);
  if (!wantsPage(req.query)) return res.json(interviews);
  const keep = textFilter(req.query.q);
  res.json(pageOf(interviews.filter(i => keep(i.candidateName, i.candidateEmail)), req.query));
}));

router.get('/:id', requireAuth, asyncRoute(async (req, res) => {
  const interview = await store.getInterview(req.params.id);
  if (!interview) return res.status(404).json({ error: 'Interview not found' });
  if (interview.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

  // Links are re-minted on read rather than stored, so a token can never
  // outlive a revoked interview and the recruiter always gets a fresh one.
  res.json({
    ...interview,
    candidateLink: participantLink(interview, 'candidate', interview.candidateName, interview.candidateEmail).webUrl,
    interviewerLink: participantLink(interview, 'interviewer', interview.recruiterName, interview.recruiterId).webUrl,
    candidateShareLink: participantLink(interview, 'candidate', interview.candidateName, interview.candidateEmail).url,
  });
}));

router.patch('/:id', requireAuth, asyncRoute(async (req, res) => {
  const interview = await store.getInterview(req.params.id);
  if (!interview) return res.status(404).json({ error: 'Interview not found' });
  if (interview.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

  const { status, notes } = req.body;
  if (status !== undefined) {
    if (!['scheduled', 'in-progress', 'completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'status must be scheduled, in-progress, completed or cancelled' });
    }
    interview.status = status;
  }
  if (notes !== undefined) interview.notes = optionalString(notes, 'Notes', { max: 4000 }) || '';

  await store.saveInterview(interview);
  res.json(interview);
}));

// ─────────────────────────────────────────────────────────────────────────
//  Public interview router - mounted at /api/interview
//
//  Reached from an emailed link, so it cannot require a login. Access is
//  granted by the token in the link itself, verified here once; the socket
//  connection then re-verifies the same token on its handshake.
// ─────────────────────────────────────────────────────────────────────────
export const publicInterviewRouter = Router();

const accessLimiter = rateLimit({ name: 'interview-access', max: 60, windowSeconds: 10 * 60 });

/**
 * Exchanges a link token for room context and a socket token.
 *
 * The role comes out of the verified token, never out of the query string. A
 * candidate cannot promote themselves by editing `?role=interviewer`, which is
 * exactly what the old room did.
 */
publicInterviewRouter.post('/access', accessLimiter, asyncRoute(async (req, res) => {
  const roomId = requireString(req.body.roomId, 'roomId', { max: 64 });
  const supplied = req.body.token || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  if (!supplied) {
    return res.status(401).json({
      error: 'This interview link is missing its access token. Open the link from your invitation email.',
      code: 'NO_TOKEN',
    });
  }

  const interview = await store.getInterviewByRoom(roomId);

  let payload;
  try {
    payload = requireInterviewToken(supplied, roomId);
  } catch (linkErr) {
    // Not a link token. It may still be a recruiter session - the interviewer
    // often opens the room from the dashboard rather than from their email.
    try {
      const { default: jwt } = await import('jsonwebtoken');
      const session = jwt.verify(String(supplied), env.jwtSecret);
      if (session.role !== 'recruiter' || !interview || interview.recruiterId !== session.email) {
        throw new Error('not the owner');
      }
      payload = {
        roomId,
        interviewId: interview.id,
        participantRole: 'interviewer',
        name: session.name,
        email: session.email,
      };
    } catch {
      const expired = linkErr.name === 'TokenExpiredError';
      return res.status(expired ? 401 : 403).json({
        error: expired
          ? 'This interview link has expired. Ask the interviewer to send a new one.'
          : 'This interview link is not valid for this room.',
        code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
        expired,
      });
    }
  }

  if (interview && interview.status === 'cancelled') {
    return res.status(410).json({ error: 'This interview was cancelled.', code: 'CANCELLED' });
  }

  // A short-lived token for the socket handshake. The link token can sit in an
  // inbox for a month; the one that opens a live connection should not.
  const socketToken = signInterviewToken({
    roomId,
    interviewId: payload.interviewId,
    participantRole: payload.participantRole,
    name: payload.name,
    email: payload.email,
    expiresIn: '6h',
  });

  res.json({
    roomId,
    role: payload.participantRole,
    name: payload.name,
    socketToken,
    realtime: { url: realtimeOrigin(req), namespace: '/interview' },
    interview: interview
      ? {
          id: interview.id,
          status: interview.status,
          scheduledAt: interview.scheduledAt || null,
          candidateName: interview.candidateName,
          recruiterName: interview.recruiterName,
          // The other participant's label, so each side can show who it is
          // waiting for instead of a generic placeholder.
          counterpart: payload.participantRole === 'interviewer'
            ? interview.candidateName
            : interview.recruiterName,
        }
      : null,
  });
}));

/**
 * ICE servers for the peer connection.
 *
 * Served from the API rather than baked into the bundle so TURN credentials are
 * not published to every visitor, and so the relay can be changed without a
 * frontend deploy. STUN alone is enough only when both peers are on
 * cone-NAT networks; a symmetric NAT on either side needs the relay.
 */
publicInterviewRouter.get('/ice', requireInterviewAccess, (req, res) => {
  const iceServers = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ];

  if (env.turnUrls.length) {
    iceServers.push({
      urls: env.turnUrls,
      username: env.turnUsername,
      credential: env.turnCredential,
    });
  }

  res.json({
    iceServers,
    // Without a relay configured, say so plainly instead of letting the call
    // fail silently with two black tiles.
    hasRelay: env.turnUrls.length > 0,
  });
});

export default router;
