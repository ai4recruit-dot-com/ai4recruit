// Who is looking at a public page?
//
// An offer link is deliberately unauthenticated: the candidate has no account,
// so the link itself is the credential. That is fine for reading, and wrong for
// signing - because the recruiter holds the same link, and nothing stopped them
// from signing the candidate's offer themselves. The signature record even
// stamps an IP, so a recruiter-signed offer looks exactly like a candidate one.
//
// A browser cannot prove it belongs to the candidate. But it can prove it
// belongs to the recruiter, because a recruiter has a session token - so the
// asymmetry is usable: identify the recruiter positively and refuse them the
// candidate's action. Everyone else is treated as the candidate, exactly as
// before.

import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

/**
 * The signed-in recruiter's email, if this request carries a valid recruiter
 * token. Null for a candidate, an expired token, or no token at all.
 *
 * Never throws and never rejects the request: this is used to *recognise* a
 * recruiter on a public route, not to protect one.
 */
export function recruiterFromRequest(req) {
  const header = req.headers?.authorization;
  if (!header?.startsWith('Bearer ')) return null;

  try {
    const payload = jwt.verify(header.slice(7).trim(), env.jwtSecret);
    return payload?.role === 'recruiter' && payload.email ? String(payload.email) : null;
  } catch {
    return null;   // expired, forged, or a candidate token - not a recruiter
  }
}

/** True when this request is the recruiter who owns the record. */
export function isOwningRecruiter(req, ownerEmail) {
  const viewer = recruiterFromRequest(req);
  if (!viewer || !ownerEmail) return false;
  return viewer.trim().toLowerCase() === String(ownerEmail).trim().toLowerCase();
}
