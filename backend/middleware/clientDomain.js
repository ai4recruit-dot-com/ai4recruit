// Puts each API request in the context of the client domain it came from, so
// its hiring data is read from and written to the client database.
//
// The app sends the client domain's id with every call it makes on a client's
// address (X-Client-Domain, see frontend/src/api.js). An image in an email
// cannot send a header, so ?cd= does the same.
//
// The id is public and proves nothing. It only chooses the database; the
// token still decides what may be seen. What it must not do is let one
// company work under another's address, so on a client domain only the linked
// account can sign in or use the recruiter panel, and nobody can sign up.

import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { norm } from '../data/store.js';
import { runForDeployment } from '../data/tenant.js';
import { getDeployment } from '../domain/deployments/deployments.js';

function recruiterEmail(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(header.slice(7).trim(), env.jwtSecret);
    return payload?.role === 'recruiter' ? norm(payload.email) : null;
  } catch {
    return null; // the route's own guard answers a bad token
  }
}

export async function clientDomain(req, res, next) {
  const id = String(req.headers['x-client-domain'] || req.query.cd || '').trim();
  if (!id) return next();
  try {
    const deployment = await getDeployment(id.slice(0, 80));
    if (!deployment) return res.status(404).json({ error: 'This site is no longer configured.', code: 'NO_DEPLOYMENT' });
    const owner = norm(deployment.ownerEmail);

    if (req.method === 'POST' && req.path === '/api/auth/signup') {
      return res.status(403).json({ error: 'Accounts for this site are created by the platform administrator.', code: 'SIGNUP_CLOSED' });
    }
    // The answer a wrong password gets, so it does not say the account exists.
    if (req.method === 'POST' && req.path === '/api/auth/login' && norm(req.body?.email) !== owner) {
      return res.status(401).json({ error: 'That email and password combination is not correct.' });
    }
    const email = recruiterEmail(req);
    if (email && email !== owner) {
      return res.status(401).json({ error: 'This account does not belong to this site. Sign in again.', code: 'WRONG_SITE' });
    }
    return runForDeployment(deployment, () => next());
  } catch (err) {
    return next(err);
  }
}
