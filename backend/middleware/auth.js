import jwt from 'jsonwebtoken';
import { env } from '../lib/env.js';

/** Signs a recruiter session token. */
export function signRecruiterToken(user) {
  return jwt.sign(
    { sub: user.email, email: user.email, name: user.name, role: 'recruiter' },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

/**
 * Signs a candidate token, scoped to one session of one assessment. Candidate
 * endpoints previously had no auth at all, so any guessed session id allowed
 * reading questions, burning Judge0 quota, and submitting into someone else's
 * attempt.
 */
export function signCandidateToken({ assessmentId, sessionId, email }) {
  return jwt.sign(
    { sub: sessionId, assessmentId, sessionId, email, role: 'candidate' },
    env.jwtSecret,
    { expiresIn: '6h' }
  );
}

function readToken(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

export function requireAuth(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Sign in to continue.' });

  try {
    const payload = jwt.verify(token, env.jwtSecret);
    if (payload.role !== 'recruiter') {
      return res.status(403).json({ error: 'This endpoint requires a recruiter account.' });
    }
    req.user = payload;
    next();
  } catch (err) {
    const expired = err.name === 'TokenExpiredError';
    res.status(401).json({
      error: expired ? 'Your session expired. Sign in again.' : 'Your session is not valid. Sign in again.',
      expired,
    });
  }
}

/**
 * Verifies a candidate token and that it matches the assessment + session in
 * the URL, so a token for one attempt cannot be replayed against another.
 */
export function requireCandidate(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Your assessment session is not verified. Restart from your invitation link.' });

  try {
    const payload = jwt.verify(token, env.jwtSecret);
    if (payload.role !== 'candidate') {
      return res.status(403).json({ error: 'This endpoint requires a candidate session.' });
    }

    const { id, sessionId } = req.params;
    if (id && payload.assessmentId !== id) {
      return res.status(403).json({ error: 'This session belongs to a different assessment.' });
    }
    if (sessionId && payload.sessionId !== sessionId) {
      return res.status(403).json({ error: 'This session token does not match the session being accessed.' });
    }

    req.candidate = payload;
    next();
  } catch (err) {
    const expired = err.name === 'TokenExpiredError';
    res.status(401).json({
      error: expired ? 'Your assessment session timed out.' : 'Your assessment session is not valid.',
      expired,
    });
  }
}

/**
 * Interview rooms are reached from an emailed link, not from a login. The link
 * therefore has to carry its own proof: a token scoped to one room and one
 * participant role, so it grants exactly the access it was minted for.
 *
 * Before this existed, /interview/:roomId?role=interviewer took the role from a
 * query string — anyone holding (or guessing) a room id could walk in as the
 * interviewer.
 */
export function signInterviewToken({ roomId, interviewId, participantRole, name, email, expiresIn = '30d' }) {
  return jwt.sign(
    {
      sub: `${roomId}:${participantRole}`,
      roomId,
      interviewId: interviewId || null,
      participantRole,
      name: name || participantRole,
      email: email || null,
      role: 'interview',
    },
    env.jwtSecret,
    { expiresIn }
  );
}

/** Verifies a token minted for one interview room + role. Throws if invalid. */
export function requireInterviewToken(token, expectedRoomId) {
  const payload = jwt.verify(String(token || ''), env.jwtSecret);
  if (payload.role !== 'interview') {
    throw new Error('Not an interview token');
  }
  if (!['interviewer', 'candidate'].includes(payload.participantRole)) {
    throw new Error('Unknown participant role');
  }
  if (expectedRoomId && payload.roomId !== expectedRoomId) {
    throw new Error('Token is for a different interview room');
  }
  return payload;
}

/**
 * Express guard for the interview endpoints. Accepts either an interview link
 * token or a recruiter session token, because the interviewer may open the room
 * straight from the dashboard rather than from their email.
 */
export function requireInterviewAccess(req, res, next) {
  const token = readToken(req) || req.query.t;
  if (!token) {
    return res.status(401).json({ error: 'This interview link is missing its access token.', code: 'NO_TOKEN' });
  }

  try {
    const payload = jwt.verify(String(token), env.jwtSecret);

    if (payload.role === 'interview') {
      const roomId = req.params.roomId || req.body?.roomId;
      if (roomId && payload.roomId !== roomId) {
        return res.status(403).json({ error: 'This link is for a different interview room.', code: 'ROOM_MISMATCH' });
      }
      req.interview = payload;
      return next();
    }

    if (payload.role === 'recruiter') {
      // Ownership is checked by the route, which has the interview record.
      req.user = payload;
      return next();
    }

    return res.status(403).json({ error: 'This token does not grant interview access.', code: 'WRONG_TOKEN_TYPE' });
  } catch (err) {
    const expired = err.name === 'TokenExpiredError';
    return res.status(401).json({
      error: expired
        ? 'This interview link has expired. Ask the interviewer to send a new one.'
        : 'This interview link is not valid.',
      code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
      expired,
    });
  }
}
