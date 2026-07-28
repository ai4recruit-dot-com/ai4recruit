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

/** Verifies a token minted for one interview room + role. */
export function requireInterviewToken(token) {
  const payload = jwt.verify(token, env.jwtSecret);
  if (payload.role !== 'interview') throw new Error('Not an interview token');
  return payload;
}

export function signInterviewToken({ roomId, participantRole, name }) {
  return jwt.sign(
    { roomId, participantRole, name, role: 'interview' },
    env.jwtSecret,
    { expiresIn: '12h' }
  );
}
