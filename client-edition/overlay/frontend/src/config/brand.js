// The company this site belongs to. The values come from brand.config.json in
// the project folder; vite.config.js puts them into the build.

import { assetUrl } from '../lib/assetUrl.js';

/* global __BRAND__ */
const config = __BRAND__;
const sectionName = config.sectionName || 'Careers';

export const brand = {
  name: config.name || 'Careers',
  sectionName,
  tagline: config.tagline || sectionName,
  description: config.seoDescription
    || `${sectionName} at ${config.name}: apply, take your assessment and follow your application in one place.`,
  seoTitle: config.seoTitle || '',
  headline: config.headline || '',
  intro: config.intro || '',
  supportEmail: config.supportEmail || '',
  logoUrl: config.logo ? assetUrl(config.logo) : null,
  primaryColor: /^#[0-9a-f]{6}$/i.test(config.primaryColor || '') ? config.primaryColor : '#1F3AE0',
  copyrightYear: new Date().getFullYear(),
};

export const storageKeys = {
  token: 'careers_token',
  user: 'careers_user',
  supportThread: 'careers_support_thread',
  adminToken: 'careers_admin_token',
  admin: 'careers_admin',
  candidateToken: (assessmentId) => `careers_candidate_${assessmentId}`,
  session: (assessmentId) => `careers_session_${assessmentId}`,
};
