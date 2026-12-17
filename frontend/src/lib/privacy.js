// Shared facts for the privacy notice, the candidate's notice and the
// request form, so they never disagree.

import { brand } from '../config/brand.js';

/** Changes whenever the candidate notice's wording does; stored with each consent. */
export const CANDIDATE_NOTICE_VERSION = 'candidate-2026-12-17';

export const PRIVACY_UPDATED = '17 December 2026';

export const PRIVACY_CONTACT = {
  role: 'Grievance Officer',
  email: brand.supportEmail,
  phone: '8867583329',
  address:
    'No. 30, 2nd Floor, 1st Main Bannerghatta Main Road, Opp. Gopalan Innovation Mall, '
    + 'BHCS Layout, BTM 2nd Stage, Bengaluru - 560076',
};

/** Where requests under the DPDP Act are made. */
export const PRIVACY_REQUEST_PATH = '/privacy/request';

/** The service providers personal data is shared with, and why. */
export const PROCESSORS = [
  ['Supabase (PostgreSQL)', 'Database hosting', 'Ireland (EU)'],
  ['Render and Vercel', 'Application hosting', 'Outside India'],
  ['Cloudinary', 'Storage of webcam snapshots, answer photos, signatures and logos', 'Outside India'],
  ['Resend', 'Email delivery (codes, invitations, reports)', 'United States'],
  ['AI model providers (Azure OpenAI, OpenAI, Anthropic, Google, Groq)', 'Marking written answers and code, reading and scoring resumes', 'United States / other'],
  ['Judge0 (RapidAPI)', 'Running submitted code', 'Outside India'],
  ['Razorpay', 'Payments by recruiters', 'India'],
];
