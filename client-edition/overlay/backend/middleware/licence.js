// Read-only mode. Reading is a GET; creating or changing anything is a POST,
// PUT, PATCH or DELETE. Refusing those covers every recruiter feature at once.

import { licenceState } from '../domain/licence/licence.js';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireLicence(req, res, next) {
  const licence = licenceState();
  if (licence.active) return next();
  return res.status(403).json({ error: licence.message, code: 'LICENCE_INACTIVE', readOnly: true, licence });
}

export const requireLicenceToWrite = (req, res, next) => (READS.has(req.method) ? next() : requireLicence(req, res, next));
