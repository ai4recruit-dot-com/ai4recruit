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

  // ── Contact details ───────────────────────────────────────────────────
  // Who to talk to about the licence, and where the company is.
  assign('contactPerson', optionalString(body.contactPerson, 'Contact person', { max: 120 }));
  assign('mobile', optionalString(body.mobile, 'Mobile number', { max: 32 }));
  assign('companyAddress', optionalString(body.companyAddress, 'Company address', { max: 400 }));

  if (body.companyWebsite !== undefined) {
    profile.companyWebsite = normaliseWebsite(body.companyWebsite);
  }

  return profile;
}

/**
 * Accepts what people actually type - "example.com", "www.example.com",
 * "https://example.com/careers" - and stores an origin. Rejecting a bare domain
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
 * The contact block: who to talk to at the company and where it is - what an
 * operator legitimately needs to see to answer a licence or support query.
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
  };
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
