// The company record: its profile and logo. There is one, and every
// assessment, job, interview and offer is filed under its id.

import { store } from '../../data/store.js';
import { brand } from '../../config/brand.js';
import { optionalString, optionalOneOf, badRequest } from '../../shared/validate.js';

export const COMPANY_ID = 'company';

export const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];
export const INDUSTRIES = [
  'Software & IT Services', 'Financial Services', 'Healthcare', 'E-commerce & Retail',
  'Manufacturing', 'Education', 'Consulting', 'Media & Entertainment',
  'Telecommunications', 'Government & Public Sector', 'Staffing & Recruitment', 'Other',
];

/** The company record, created on first use. */
export async function getCompany() {
  return (await store.getUser(COMPANY_ID))
    || store.saveUser({ email: COMPANY_ID, companyName: brand.name, createdAt: new Date().toISOString() });
}

export const updateCompany = async (fields) => {
  await getCompany();
  return store.updateUser(COMPANY_ID, (c) => { Object.assign(c, fields); });
};

export const companyLabel = (company) => company?.companyName || brand.name;

export function companyProfileOf(company) {
  return {
    companyName: company?.companyName || null,
    companyWebsite: company?.companyWebsite || null,
    companySize: company?.companySize || null,
    industry: company?.industry || null,
    phone: company?.phone || null,
    country: company?.country || null,
  };
}

/** The profile fields present in a request. A field that is left out stays as it is. */
export function readCompanyProfile(body = {}) {
  const profile = {};
  const read = (key, clean) => { if (body[key] !== undefined) profile[key] = clean(body[key]); };
  read('companyName', v => optionalString(v, 'Company name', { max: 120 }));
  read('phone', v => optionalString(v, 'Phone number', { max: 32 }));
  read('country', v => optionalString(v, 'Country', { max: 80 }));
  read('industry', v => optionalOneOf(v, 'Industry', INDUSTRIES));
  read('companySize', v => optionalOneOf(v, 'Company size', COMPANY_SIZES));
  read('companyWebsite', website);
  return profile;
}

function website(value) {
  const raw = optionalString(value, 'Company website', { max: 200 });
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.hostname.includes('.')) return `${url.protocol}//${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
  } catch { /* answered below */ }
  throw badRequest('Company website is not a valid address');
}
