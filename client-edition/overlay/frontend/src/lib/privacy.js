// What the privacy notice says that depends on your setup. Check it with your
// legal adviser, and change PROCESSORS when you use other providers.

import { brand } from '../config/brand.js';

/** Recorded with each candidate's consent. Change it when the notice changes. */
export const CANDIDATE_NOTICE_VERSION = 'candidate-1';
export const PRIVACY_UPDATED = '24 December 2026';
export const PRIVACY_REQUEST_PATH = '/privacy/request';

export const PRIVACY_CONTACT = {
  role: 'Grievance Officer',
  email: brand.supportEmail,
  address: '',
};

/** Provider, what it is used for, where it processes data. */
export const PROCESSORS = [
  ['PostgreSQL hosting provider', 'Database', 'Depends on the region chosen'],
  ['Application hosting provider', 'Running this website and its API', 'Outside India'],
  ['Cloudinary', 'Storing webcam snapshots, answer photos, signatures and logos', 'Outside India'],
  ['Resend', 'Sending email (codes, invitations, offers)', 'United States'],
  ['AI model provider', 'Marking written answers and code, reading and scoring resumes', 'United States / other'],
  ['Judge0 (RapidAPI)', 'Running submitted code', 'Outside India'],
];
