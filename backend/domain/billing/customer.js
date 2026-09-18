// The customer record.
//
// For AI4RECRUIT the customer is the recruiter and the company they hire for -
// candidates are the recruiter's data, not ours, and are deliberately absent
// from everything in this file and from the admin panel that reads it.
//
// Company details were never captured before: the user record held only email,
// name, password hash and plan, so there was nothing for an admin to look at
// beyond an email address. These fields are all optional and additive, so an
// account created before they existed still reads back cleanly.

import { optionalString, optionalOneOf, badRequest } from '../../shared/validate.js';

export const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];

export const INDUSTRIES = [
  'Software & IT Services', 'Financial Services', 'Healthcare', 'E-commerce & Retail',
  'Manufacturing', 'Education', 'Consulting', 'Media & Entertainment',
  'Telecommunications', 'Government & Public Sector', 'Staffing & Recruitment', 'Other',
];

/**
 * Validates and normalises the company block from a request body.
 *
 * Every field is optional, so this is safe to run on both signup and profile
 * update. `undefined` means "not supplied, leave alone"; an empty string means
 * "clear it", which is why the two are kept distinct rather than collapsed.
 */
export function readCompanyProfile(body = {}) {
  const profile = {};

  const assign = (key, value) => {
    if (body[key] === undefined) return;      // absent: caller keeps the stored value
    profile[key] = value;
  };

  assign('companyName', optionalString(body.companyName, 'Company name', { max: 120 }));
  assign('jobTitle', optionalString(body.jobTitle, 'Job title', { max: 120 }));
  assign('phone', optionalString(body.phone, 'Phone number', { max: 32 }));
  assign('country', optionalString(body.country, 'Country', { max: 80 }));
  assign('industry', optionalOneOf(body.industry, 'Industry', INDUSTRIES));
  assign('companySize', optionalOneOf(body.companySize, 'Company size', COMPANY_SIZES));

  // ── Billing identity ──────────────────────────────────────────────────
  // Needed on a tax invoice, and the reason these exist at all: an invoice
  // without the buyer's address, GSTIN and a person to contact is not much use
  // to whoever has to file it.
  assign('contactPerson', optionalString(body.contactPerson, 'Contact person', { max: 120 }));
  assign('mobile', optionalString(body.mobile, 'Mobile number', { max: 32 }));
  assign('companyAddress', optionalString(body.companyAddress, 'Company address', { max: 400 }));

  if (body.gstin !== undefined) profile.gstin = normaliseGstin(body.gstin);
  if (body.pan !== undefined) profile.pan = normalisePan(body.pan);

  if (body.companyWebsite !== undefined) {
    profile.companyWebsite = normaliseWebsite(body.companyWebsite);
  }

  return profile;
}

/**
 * PAN - ten characters, five letters, four digits, one letter.
 *
 * Stored uppercase and without spaces, because that is how it is printed on a
 * tax document and how anyone searching for it will type it. Validated rather
 * than accepted blindly: a mistyped PAN on an invoice is a problem the
 * customer only discovers at filing time, months later.
 */
function normalisePan(value) {
  const raw = optionalString(value, 'PAN', { max: 20 });
  if (!raw) return null;

  const pan = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
    throw badRequest('PAN must be 10 characters, like ABCDE1234F.');
  }
  return pan;
}

/**
 * GSTIN - 15 characters: two state digits, the holder's PAN, an entity code,
 * a literal Z, and a checksum character.
 *
 * The format is checked; the checksum is not. Getting that wrong would reject
 * a valid number, which is worse than storing one that is merely well-formed.
 */
function normaliseGstin(value) {
  const raw = optionalString(value, 'GST number', { max: 20 });
  if (!raw) return null;

  const gstin = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
    throw badRequest('GST number must be 15 characters, like 29ABCDE1234F1Z5.');
  }
  return gstin;
}

/**
 * Accepts what people actually type - "acme.com", "www.acme.com",
 * "https://acme.com/careers" - and stores an origin. Rejecting a bare domain
 * would be technically correct and practically useless.
 */
function normaliseWebsite(value) {
  const raw = optionalString(value, 'Company website', { max: 200 });
  if (!raw) return null;

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw badRequest('Company website is not a valid address');
  }
  if (!url.hostname.includes('.')) {
    throw badRequest('Company website is not a valid address');
  }
  return `${url.protocol}//${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
}

/**
 * The email domain, used as a fallback grouping when a company name has not
 * been filled in - free-mail domains are excluded because they say nothing
 * about which company the recruiter belongs to.
 */
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
  'zoho.com', 'yandex.com', 'mail.com', 'gmx.com', 'rediffmail.com',
]);

export function emailDomain(email) {
  const domain = String(email || '').split('@')[1];
  return domain ? domain.toLowerCase() : null;
}

export function corporateDomain(email) {
  const domain = emailDomain(email);
  return domain && !FREE_MAIL.has(domain) ? domain : null;
}

/** Best available company label: what they told us, else their email domain. */
export function companyLabel(user) {
  return user?.companyName || corporateDomain(user?.email) || null;
}

/** The company block as returned to the account owner and to an admin. */
export function companyProfileOf(user) {
  return {
    companyName: user?.companyName || null,
    companyWebsite: user?.companyWebsite || null,
    companySize: user?.companySize || null,
    industry: user?.industry || null,
    jobTitle: user?.jobTitle || null,
    phone: user?.phone || null,
    country: user?.country || null,
  };
}

/**
 * The billing block: the buyer details an invoice needs, and the ones an
 * operator legitimately needs to see to answer a support query.
 *
 * Deliberately separate from companyProfileOf rather than folded into it -
 * profileCompleteness() divides by that object's field count, so adding keys
 * there would silently move every existing customer's completeness score.
 */
export function billingProfileOf(user) {
  return {
    contactPerson: user?.contactPerson || null,
    mobile: user?.mobile || null,
    companyAddress: user?.companyAddress || null,
    gstin: user?.gstin || null,
  };
}

/**
 * PAN, on its own, because it is the one field with a different audience.
 *
 * It is a government tax identifier: the account owner needs to see and edit
 * it, and it has to appear on their invoice, but an operator browsing the
 * customer list has no reason to read it. So it is never spread into the admin
 * payload - see routes/admin.js, which uses billingProfileOf and not this.
 */
export function taxProfileOf(user) {
  return { pan: user?.pan || null };
}

/**
 * How complete a customer record is, 0–100. The admin panel sorts and filters
 * on it, because a customer with no company details is the one worth chasing.
 */
export function profileCompleteness(user) {
  const fields = companyProfileOf(user);
  const filled = Object.values(fields).filter(Boolean).length;
  return Math.round((filled / Object.keys(fields).length) * 100);
}
