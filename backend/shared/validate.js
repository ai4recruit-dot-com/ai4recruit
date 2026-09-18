// Small validation helpers. Every user-supplied field goes through one of
// these so routes never trust req.body shapes.

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, msg, details);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function requireString(value, field, { min = 1, max = 500 } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    throw badRequest(`${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min) throw badRequest(`${field} must be at least ${min} characters`);
  if (trimmed.length > max) throw badRequest(`${field} must be ${max} characters or fewer`);
  return trimmed;
}

export function optionalString(value, field, { max = 2000 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be text`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw badRequest(`${field} must be ${max} characters or fewer`);
  return trimmed;
}

export function requireEmail(value, field = 'email') {
  const email = requireString(value, field, { max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest(`Enter a valid ${field}`);
  return email;
}

export function requireInt(value, field, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw badRequest(`${field} must be a whole number`);
  if (n < min || n > max) throw badRequest(`${field} must be between ${min} and ${max}`);
  return n;
}

export function optionalInt(value, field, opts = {}) {
  if (value === undefined || value === null || value === '') return null;
  return requireInt(value, field, opts);
}

export function requireOneOf(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw badRequest(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function optionalOneOf(value, field, allowed) {
  if (value === undefined || value === null || value === '') return null;
  return requireOneOf(value, field, allowed);
}

export function requireArray(value, field, { min = 1, max = 50 } = {}) {
  if (!Array.isArray(value)) throw badRequest(`${field} must be a list`);
  if (value.length < min) throw badRequest(`Add at least ${min} ${field}`);
  if (value.length > max) throw badRequest(`${field} is limited to ${max} entries`);
  return value;
}

/** Rejects an ISO date that isn't parseable. Returns null when absent. */
export function optionalDate(value, field) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw badRequest(`${field} is not a valid date`);
  return d.toISOString();
}

/** Escapes text before it is interpolated into an HTML email body. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Wraps an async route so thrown errors reach the central error handler. */
export function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
