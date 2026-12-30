// Ends a recruiter's session as soon as their login is removed or its password
// is changed, wherever the token came from. The interview room also sends one
// in the address (?t=) or the body.

import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { readLogins, sessionLogin } from '../domain/team/logins.js';

function recruiterSessions(req) {
  const header = req.headers.authorization || '';
  const supplied = [header.startsWith('Bearer ') ? header.slice(7).trim() : null, req.query.t, req.body?.token];
  return supplied.filter(t => typeof t === 'string' && t.includes('.')).flatMap((token) => {
    try {
      const payload = jwt.verify(token, env.jwtSecret);
      return payload?.role === 'recruiter' ? [payload] : [];
    } catch {
      return []; // the route itself answers a bad token
    }
  });
}

export async function checkSession(req, res, next) {
  const sessions = recruiterSessions(req);
  if (!sessions.length) return next();
  try {
    const logins = await readLogins();
    const people = sessions.map(s => sessionLogin(logins, 'recruiter', s));
    if (people.some(p => !p)) {
      return res.status(401).json({ error: 'This session has ended. Sign in again.', code: 'SESSION_ENDED' });
    }
    [req.login] = people;
    return next();
  } catch (err) {
    return next(err);
  }
}
