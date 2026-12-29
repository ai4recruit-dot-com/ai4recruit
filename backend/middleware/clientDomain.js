// Puts each API request in the context of the client domain it came from, so
// its hiring data is read from and written to the client database.
//
// The app sends the client domain's id with every call it makes on a client's
// address (X-Client-Domain, see frontend/src/api.js). An image in an email
// cannot send a header, so ?cd= does the same.
//
// The id is public and proves nothing. It only chooses the database; the
// token still decides what may be seen. What it must not do is let one
// company work under another's address, so here a recruiter session is only
// good on the address it was opened on: a client's login works on that client's
// address alone (domain/deployments/clientLogins.js), and nobody can sign up.

import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { norm } from '../data/store.js';
import { runForDeployment } from '../data/tenant.js';
import { getDeployment } from '../domain/deployments/deployments.js';
import { readLogins, sessionLogin } from '../domain/deployments/clientLogins.js';

const WRONG_SITE = { error: 'This account does not belong to this site. Sign in again.', code: 'WRONG_SITE' };

/** Every recruiter session in the request. The interview room also takes one in ?t= or the body. */
function recruiterSessions(req) {
  const header = req.headers.authorization || '';
  const supplied = [header.startsWith('Bearer ') ? header.slice(7).trim() : null, req.query.t, req.body?.token];
  return supplied.filter(t => typeof t === 'string' && t.includes('.')).flatMap((token) => {
    try {
      const payload = jwt.verify(token, env.jwtSecret);
      return payload?.role === 'recruiter' ? [payload] : [];
    } catch {
      return []; // the route's own guard answers a bad token
    }
  });
}

export async function clientDomain(req, res, next) {
  // A page asking which client it is on cannot name one yet. Refusing the
  // session it carries signed a client's recruiter out on every reload.
  if (req.path.startsWith('/api/public/deployment')) return next();
  const id = String(req.headers['x-client-domain'] || req.query.cd || '').trim();
  const sessions = recruiterSessions(req);
  // A client's login on our own site, or on another client's.
  if (sessions.some(s => s.deploymentId && s.deploymentId !== id)) return res.status(401).json(WRONG_SITE);
  if (!id) return next();
  try {
    // Read together: each is a trip to a different database.
    const siteId = id.slice(0, 80);
    const [deployment, logins] = await Promise.all([getDeployment(siteId), sessions.length ? readLogins({ id: siteId }) : []]);
    if (!deployment) return res.status(404).json({ error: 'This site is no longer configured.', code: 'NO_DEPLOYMENT' });

    if (req.method === 'POST' && req.path === '/api/auth/signup') {
      return res.status(403).json({ error: 'Accounts for this site are created by the platform administrator.', code: 'SIGNUP_CLOSED' });
    }
    if (sessions.length) {
      if (sessions.some(s => norm(s.email) !== norm(deployment.ownerEmail))) return res.status(401).json(WRONG_SITE);
      const checked = sessions.map(s => sessionLogin(logins, 'recruiter', s));
      if (checked.some(c => !c.valid)) {
        return res.status(401).json({ error: 'This session has ended. Sign in again.', code: 'SESSION_ENDED' });
      }
      req.clientLogin = checked[0].login;
    }
    return runForDeployment(deployment, () => next());
  } catch (err) {
    return next(err);
  }
}
