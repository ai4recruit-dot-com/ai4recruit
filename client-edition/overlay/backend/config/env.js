// All settings, read once from the environment (backend/.env on your computer,
// the hosting dashboard in production). See .env.example for what each one is.

import { brand } from './brand.js';

const REQUIRED = ['JWT_SECRET', 'DATABASE_URL'];

/** A value, even when a whole "KEY=value" line was pasted into a dashboard's value box. */
function read(key, fallback = '') {
  const value = String(process.env[key] ?? '').trim();
  return (value.startsWith(`${key}=`) ? value.slice(key.length + 1).trim() : value) || fallback;
}
const days = (key) => Math.max(0, Number(read(key)) || 0);

export const env = {
  port: Number(read('PORT')) || 5000,
  nodeEnv: read('NODE_ENV', 'development'),
  jwtSecret: read('JWT_SECRET'),
  licenceKey: read('LICENCE_KEY'),
  licenceToken: read('LICENCE_TOKEN'),

  // DATABASE_URL is used while running, DIRECT_URL to create the tables.
  databaseUrl: read('DATABASE_URL'),
  directUrl: read('DIRECT_URL'),
  databaseSchema: read('DATABASE_SCHEMA', 'app'),
  databasePoolMax: Number(read('DATABASE_POOL_MAX')) || 10,

  // AI providers. Each one with a key appears as a choice for recruiters.
  azureKey: read('AZURE_OPENAI_API_KEY'),
  azureEndpoint: read('AZURE_OPENAI_ENDPOINT'),
  azureModel: read('AZURE_OPENAI_MODEL'),
  azureApiVersion: read('AZURE_OPENAI_API_VERSION', '2024-10-21'),
  anthropicKey: read('ANTHROPIC_API_KEY'),
  anthropicModel: read('ANTHROPIC_MODEL', 'claude-opus-5-5'),
  geminiKey: read('GEMINI_API_KEY'),
  geminiModel: read('GEMINI_MODEL', 'gemini-2.5-flash'),
  openaiKey: read('OPENAI_API_KEY'),
  openaiModel: read('OPENAI_MODEL', 'gpt-4o'),
  groqApiKey: read('GROQ_API_KEY'),
  groqModelQuestions: read('GROQ_MODEL_QUESTIONS', 'llama-3.3-70b-versatile'),
  groqModelScoring: read('GROQ_MODEL_SCORING', 'llama-3.3-70b-versatile'),
  aiDefaultProvider: read('AI_DEFAULT_PROVIDER').toLowerCase(),

  judge0Key: read('JUDGE0_API_KEY'),
  resendApiKey: read('RESEND_API_KEY'),
  emailFrom: read('EMAIL_FROM'),

  // The public address of this API. Emails and interview calls use it.
  publicApiUrl: read('PUBLIC_API_URL').replace(/\/$/, ''),
  adminSessionTtl: read('ADMIN_SESSION_TTL', '8h'),

  turnUrls: read('TURN_URLS').split(',').map(s => s.trim()).filter(Boolean),
  turnUsername: read('TURN_USERNAME'),
  turnCredential: read('TURN_CREDENTIAL'),

  brandName: brand.name,
  supportEmail: read('SUPPORT_EMAIL', brand.supportEmail),
  // The help chat. Without a model it still answers the common questions.
  supportBotEnabled: read('SUPPORT_BOT_ENABLED') !== 'false',
  supportBotModel: read('SUPPORT_BOT_MODEL'),
  // Told about every message people leave there.
  supportInboxEmail: read('SUPPORT_INBOX_EMAIL'),
  supportQueryTtlDays: days('SUPPORT_MESSAGE_DAYS') || 90,
  // Told about every new personal data request, and named on the privacy page.
  privacyContactEmail: read('PRIVACY_CONTACT_EMAIL', brand.supportEmail),

  // 0 keeps data until it is deleted by hand.
  candidateRetentionDays: days('CANDIDATE_RETENTION_DAYS'),
  proctoringRetentionDays: days('PROCTORING_RETENTION_DAYS'),
};

const frontendUrls = read('FRONTEND_URL', 'http://localhost:3000')
  .split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);

/** Where links in emails point. May include a path, e.g. https://www.example.com/careers */
export const primaryFrontendUrl = frontendUrls[0];

/** The browser addresses allowed to call this API. */
export const allowedOrigins = [...new Set(frontendUrls.map((url) => {
  try { return new URL(url).origin; } catch { return url; }
}))];

export const isProd = env.nodeEnv === 'production';

/** Throws when something required is missing, so the server does not start half-configured. */
export function assertEnv() {
  const missing = REQUIRED.filter(k => !read(k));
  if (missing.length) {
    throw new Error(`Missing required settings: ${missing.join(', ')}\nCopy backend/.env.example to backend/.env and fill these in.`);
  }
  if (env.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. Make one with:\n  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
}

/** What is switched off because its setting is empty. Printed when the server starts. */
export function envWarnings() {
  const warn = [];
  const ai = (env.azureKey && env.azureEndpoint) || env.groqApiKey || env.anthropicKey || env.geminiKey || env.openaiKey;
  if (!ai) warn.push('No AI provider key is set - questions cannot be generated.');
  if (env.azureKey && !(env.azureEndpoint && env.azureModel)) warn.push('AZURE_OPENAI_API_KEY also needs AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_MODEL.');
  if (!env.resendApiKey) warn.push('RESEND_API_KEY is not set - no email is sent (invitations, codes, offers). Codes are printed here instead.');
  else if (!env.emailFrom) warn.push('EMAIL_FROM is not set - set it to an address on the domain you verified in Resend.');
  if (!env.judge0Key) warn.push('JUDGE0_API_KEY is not set - coding questions cannot be run.');
  if (!env.turnUrls.length) warn.push('TURN_URLS is not set - interview video may fail on strict office networks.');
  if (isProd && !env.publicApiUrl) warn.push('PUBLIC_API_URL is not set - set it to the public address of this API.');
  if (isProd && /localhost/.test(primaryFrontendUrl)) warn.push('FRONTEND_URL still points at localhost - links in emails will not work.');
  return warn;
}
