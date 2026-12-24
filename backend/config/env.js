// Central environment handling. Validates on boot so the server fails loudly
// at startup instead of throwing 500s on the first request.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Plus a database: DATABASE_URL (PostgreSQL), or the older Upstash pair. See assertEnv.
const REQUIRED = ['JWT_SECRET'];

/**
 * Reads an environment variable, tolerating a value that still has its own
 * "KEY=" prefix stuck to the front.
 *
 * Hosting dashboards ask for the key and the value separately, but the thing
 * being copied is usually a whole .env line. The result parses as a string
 * either way, so nothing fails - the setting just silently does nothing.
 */
const pastedKeys = [];

function readEnv(key) {
  const raw = process.env[key];
  if (raw === undefined) return undefined;

  const value = String(raw).trim();
  const prefix = `${key}=`;
  if (value.startsWith(prefix)) {
    pastedKeys.push(key);
    return value.slice(prefix.length).trim();
  }
  return value;
}

/**
 * Which variables were set with their own name still in the value.
 *
 * De-duplicated: a variable read more than once (the fingerprint list is read
 * twice, for the valid and the invalid halves) must still be reported once.
 */
export const pastedEnvKeys = () => [...new Set(pastedKeys)];

/**
 * A boolean that accepts what people actually type.
 *
 * The old \`=== 'true'\` rejected "TRUE", "True", "1" and " true " alike, all of
 * which anyone would reasonably expect to switch a flag on.
 */
function readBool(key, fallback = false) {
  const value = readEnv(key);
  if (value === undefined || value === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(value.toLowerCase());
}

/** One SHA-256 fingerprint: 32 colon-separated hex pairs. */
const FINGERPRINT = /^(?:[0-9a-f]{2}:){31}[0-9a-f]{2}$/i;

/**
 * The logo file in backend/public. A host dashboard can still name a file
 * that was renamed since, which would break /logo.png and the PDFs.
 * In that case the current default file is used, with a warning.
 */
const DEFAULT_LOGO_FILE = 'ai4recruit-logo.png';
function logoFile() {
  const configured = (process.env.BRAND_LOGO_FILE || '').trim();
  if (!configured) return DEFAULT_LOGO_FILE;
  const here = path.dirname(fileURLToPath(import.meta.url));
  if (fs.existsSync(path.join(here, '..', 'public', configured))) return configured;
  console.warn(`[env] BRAND_LOGO_FILE=${configured} is not in backend/public - using ${DEFAULT_LOGO_FILE}. Update BRAND_LOGO_FILE on the host.`);
  return DEFAULT_LOGO_FILE;
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || '',

  // PostgreSQL holds all data. DATABASE_URL is the runtime connection (Supabase
  // transaction pooler, port 6543); DIRECT_URL creates the tables (session
  // pooler, port 5432). When DATABASE_URL is blank the app falls back to Upstash.
  databaseUrl: process.env.DATABASE_URL || '',
  directUrl: process.env.DIRECT_URL || '',
  // The second database: hiring data created on client domains. See data/tenant.js.
  clientDatabaseUrl: readEnv('CLIENT_DATABASE_URL') || '',
  clientDirectUrl: readEnv('CLIENT_DIRECT_URL') || '',
  clientDatabaseSchema: process.env.CLIENT_DATABASE_SCHEMA || process.env.DATABASE_SCHEMA || 'app',
  databaseSchema: process.env.DATABASE_SCHEMA || 'app',
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX) || 10,

  // Upstash Redis. With DATABASE_URL set it is only a cache in front of
  // PostgreSQL, and the app keeps working from the database when it is down.
  redisUrl: process.env.UPSTASH_REDIS_REST_URL || '',
  redisToken: process.env.UPSTASH_REDIS_REST_TOKEN || '',

  // Azure OpenAI / Azure AI Foundry
  azureKey: process.env.AZURE_OPENAI_API_KEY || '',
  azureEndpoint: process.env.AZURE_OPENAI_ENDPOINT || '',
  azureModel: process.env.AZURE_OPENAI_MODEL || '',
  azureApiVersion: process.env.AZURE_OPENAI_API_VERSION || '2024-10-21',

  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModelQuestions: process.env.GROQ_MODEL_QUESTIONS || 'llama-3.3-70b-versatile',
  groqModelScoring: process.env.GROQ_MODEL_SCORING || 'llama-3.3-70b-versatile',

  // Further AI providers. Each one with a key shows up as a choice when a
  // recruiter generates questions; the rest stay hidden.
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  geminiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  openaiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o',
  // GitHub Copilot via the Copilot SDK: a GitHub token (fine-grained PAT with
  // the "Copilot Requests" permission) from an account with a Copilot plan.
  copilotToken: process.env.GITHUB_COPILOT_TOKEN || '',
  // "auto" lets Copilot pick, and is the only choice on Copilot Free. Paid
  // plans can name a model (e.g. one from Admin → AI usage).
  copilotModel: process.env.GITHUB_COPILOT_MODEL || 'auto',
  // Which configured provider is used when nobody picked one (JD reading, code
  // review, the support bot, and the preselected choice on the form). Blank
  // keeps the old order: Azure, then Claude, Gemini, OpenAI, Copilot, Groq.
  // The admin panel can override this at runtime.
  aiDefaultProvider: (process.env.AI_DEFAULT_PROVIDER || '').trim().toLowerCase(),

  judge0Url: process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com',
  judge0Key: process.env.JUDGE0_API_KEY || '',

  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'AI4RECRUIT <hr@ai4recruit.com>',

  // ── Admin panel ────────────────────────────────────────────────────────
  // A single shared secret that gates admin *registration* only. There is no
  // self-serve admin signup: creating an admin requires this token in an
  // Authorization header, so possession of the server's environment is the
  // prerequisite for minting one. It is never accepted for anything else.
  adminRegistrationToken: process.env.ADMIN_TOKEN || '',
  // Admin sessions are shorter than recruiter ones - the blast radius of a
  // stolen admin token is every customer record.
  adminSessionTtl: process.env.ADMIN_SESSION_TTL || '8h',

  // Optional override for the origin handed to the browser for WebSockets.
  // Set it when the API sits behind a proxy that rewrites Host.
  publicApiUrl: process.env.PUBLIC_API_URL || '',

  // WebRTC. Google's public STUN is enough for same-network calls, but a
  // symmetric NAT on either side needs a TURN relay - without one the
  // interview room connects the socket and then shows two black tiles.
  turnUrls: (process.env.TURN_URLS || '').split(',').map(s => s.trim()).filter(Boolean),
  turnUsername: process.env.TURN_USERNAME || '',
  turnCredential: process.env.TURN_CREDENTIAL || '',

  // ── Licences ───────────────────────────────────────────────────────────
  // AI4RECRUIT is sold directly: an operator sets each company's licence dates
  // from the admin panel. The app keeps no payment or invoice records and has
  // no payment gateway. See domain/licence/licence.js.
  //
  // How often the background sweep looks for licences and trials that are
  // about to end, and sends the reminder for each milestone once.
  licenceSweepMinutes: Number(process.env.LICENCE_SWEEP_MINUTES || process.env.DUNNING_SWEEP_MINUTES) || 60,

  // ── Brand assets used in email ─────────────────────────────────────────
  // One logo everywhere. Emails cannot use a relative path, so the absolute
  // URL is configured rather than guessed.
  brandName: process.env.BRAND_NAME || 'AI4RECRUIT',
  brandLogoFile: logoFile(),
  emailLogoUrl: process.env.EMAIL_LOGO_URL || '',
  supportEmail: process.env.SUPPORT_EMAIL || 'support@ai4recruit.com',

  // ── Support assistant (the help widget on the marketing site) ──────────
  supportBotEnabled: process.env.SUPPORT_BOT_ENABLED !== 'false',
  supportBotModel: process.env.SUPPORT_BOT_MODEL || '',
  // A query left with the widget is kept this long so an operator can answer it.
  supportQueryTtlDays: Number(process.env.SUPPORT_QUERY_TTL_DAYS) || 90,
  supportInboxEmail: process.env.SUPPORT_INBOX_EMAIL || process.env.SUPPORT_EMAIL || '',

  // ── Personal data (DPDP Act) ───────────────────────────────────────────
  // Where privacy requests and grievances are answered from, as published on
  // the privacy notice.
  privacyContactEmail: process.env.PRIVACY_CONTACT_EMAIL || 'ai4recruit@ai4recruit.com',
  // Retention, in days. 0 (the default) keeps data until it is deleted by
  // hand. CANDIDATE_RETENTION_DAYS erases an assessment attempt (and a job
  // application) that long after it ended; PROCTORING_RETENTION_DAYS deletes
  // only the webcam snapshots and activity events, keeping the score.
  candidateRetentionDays: Math.max(0, Number(process.env.CANDIDATE_RETENTION_DAYS) || 0),
  proctoringRetentionDays: Math.max(0, Number(process.env.PROCTORING_RETENTION_DAYS) || 0),

  // ── Store-review test accounts ─────────────────────────────────────────
  // Google and Apple both review a build by actually using it, and both need
  // to get past a login they have no inbox for. A reviewer cannot receive the
  // candidate's emailed OTP, so without this the assessment flow is untestable
  // and the submission is rejected.
  //
  // Narrow on purpose. The fixed code applies ONLY to addresses named in
  // TEST_EMAILS, and only while TEST_MODE_ENABLED is exactly 'true'. Every
  // other account keeps the crypto.randomInt code it always had - this cannot
  // weaken a real candidate's verification even if it is left switched on.
  testModeEnabled: process.env.TEST_MODE_ENABLED === 'true',
  testOtp: /^\d{4,8}$/.test(process.env.TEST_OTP || '') ? process.env.TEST_OTP : '123456',
  testEmails: (process.env.TEST_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean),

  // ── Operator notifications ─────────────────────────────────────────────
  // Where operator alerts go. Falls back to the support inbox, because that is
  // already a monitored address.
  adminNotifyEmail: process.env.ADMIN_NOTIFY_EMAIL
    || process.env.SUPPORT_INBOX_EMAIL || process.env.SUPPORT_EMAIL || '',
  // Where the panel lives, for the deep link in that email. Blank derives it
  // from the first FRONTEND_URL entry.
  adminPanelUrl: process.env.ADMIN_PANEL_URL || '',
  paymentNotifyAdmin: process.env.PAYMENT_NOTIFY_ADMIN !== 'false',

  // ── Mobile app deep links ──────────────────────────────────────────────
  // An emailed assessment or interview link opens the Flutter app when it is
  // installed and the website when it is not. Every identifier lives here so
  // shipping a new app id is an environment change, not a code change.
  appLinksEnabled: readBool('APP_LINKS_ENABLED'),
  appName: process.env.APP_NAME || 'AI4RECRUIT',
  androidPackageName: readEnv('ANDROID_PACKAGE_NAME') || readEnv('APP_PACKAGE_NAME') || '',
  iosBundleId: process.env.IOS_BUNDLE_ID || process.env.APP_BUNDLE_ID || '',
  appScheme: readEnv('APP_SCHEME') || '',
  // Universal / App Links host, when the app claims https links directly.
  appLinkHost: process.env.APP_LINK_HOST || '',
  playStoreUrl: process.env.PLAY_STORE_URL || '',
  appStoreUrl: process.env.APP_STORE_URL || '',
  // 'ask' shows the chooser, 'app' tries the app first, 'web' skips it.
  appLinkDefault: ['ask', 'app', 'web'].includes(process.env.APP_LINK_DEFAULT)
    ? process.env.APP_LINK_DEFAULT
    : 'ask',
  // Digital Asset Links / AASA verification material, served from /.well-known.
  // Invalid entries are dropped rather than published: assetlinks.json with a
  // malformed fingerprint in it is worse than one without, because Android
  // caches a failed verification.
  androidSha256Fingerprints: (readEnv('ANDROID_SHA256_FINGERPRINTS') || '')
    .split(',').map(s => s.trim()).filter(s => FINGERPRINT.test(s)),
  // Kept separately so the boot check can say what was rejected and why.
  androidFingerprintsRejected: (readEnv('ANDROID_SHA256_FINGERPRINTS') || '')
    .split(',').map(s => s.trim()).filter(s => s && !FINGERPRINT.test(s)),
  iosTeamId: process.env.IOS_TEAM_ID || '',
};

// Comma-separated list so staging + production + local can all be allowed.
export const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map(s => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const primaryFrontendUrl = allowedOrigins[0] || 'http://localhost:3000';

/** Where an operator opens the admin panel - used in notification emails. */
export const adminPanelUrl =
  (env.adminPanelUrl || `${primaryFrontendUrl.replace(/\/$/, '')}/admin`).replace(/\/$/, '');

/**
 * Absolute URL of the one logo used across the product - the web app, the
 * favicon and every email. An email client cannot resolve a relative path, so
 * this has to be absolute and it has to be reachable.
 *
 * Order matters, and the old order was the bug. It went straight to the
 * front-end origin, which is a single-page app that may be served from a
 * sub-path, behind a rewrite, or from a host that does not serve the file at
 * its root at all - so the mail client requested an image that 404'd, and
 * every email arrived with a broken logo.
 *
 * THIS server definitely serves backend/public at its own root (see app.js),
 * so the API origin is the one place the file is guaranteed to exist. It is
 * preferred over the site; an explicit EMAIL_LOGO_URL still wins over both,
 * for anyone hosting the asset on a CDN.
 */
const logoOrigin = (env.publicApiUrl || '').replace(/\/$/, '');

export const brandLogoUrl =
  env.emailLogoUrl
  || (logoOrigin ? `${logoOrigin}/${env.brandLogoFile}` : '')
  || `${primaryFrontendUrl.replace(/\/$/, '')}/${env.brandLogoFile}`;

/** True when enough is configured for a link to try opening the mobile app. */
export const appLinksReady =
  env.appLinksEnabled && !!(env.appScheme || env.appLinkHost);

export const isProd = env.nodeEnv === 'production';

/** Throws if anything required is missing. Called once from server.js. */
export function assertEnv() {
  const missing = REQUIRED.filter(k => !process.env[k]);
  if (!process.env.DATABASE_URL && !(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)) {
    missing.push('DATABASE_URL');
  }
  if (missing.length) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}\n` +
      `Copy backend/.env.example to backend/.env and fill these in.`
    );
  }
  if (env.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. Generate one with:\n  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
}

/** Non-fatal warnings for optional integrations, printed once on boot. */
export function envWarnings() {
  const warn = [];

  const hasAzure = env.azureKey && env.azureEndpoint;
  if (hasAzure && !env.azureModel) {
    warn.push('AZURE_OPENAI_MODEL is not set - it must be your deployment name, not the base model name.');
  }
  if (!hasAzure && !env.groqApiKey && !env.anthropicKey && !env.geminiKey && !env.openaiKey && !env.copilotToken) {
    warn.push('No AI provider configured (set ANTHROPIC_API_KEY, GEMINI_API_KEY, AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, OPENAI_API_KEY, GITHUB_COPILOT_TOKEN or GROQ_API_KEY) - question generation and code review are disabled.');
  }
  if (env.azureKey && !env.azureEndpoint) {
    warn.push('AZURE_OPENAI_API_KEY is set but AZURE_OPENAI_ENDPOINT is missing - Azure will not be used.');
  }
  if (!env.judge0Key) warn.push('JUDGE0_API_KEY is not set - code challenges cannot be executed.');
  if (!env.resendApiKey) warn.push('RESEND_API_KEY is not set - no email will be delivered (candidate verification codes, invites, offers).');
  if (!env.adminRegistrationToken) {
    warn.push('ADMIN_TOKEN is not set - no new admin can be registered. Set it to a 32+ char secret to enable POST /api/admin/register.');
  } else if (env.adminRegistrationToken.length < 32) {
    warn.push('ADMIN_TOKEN is shorter than 32 characters - it is the only thing standing between the internet and an admin account.');
  }
  if (env.testModeEnabled) {
    if (!env.testEmails.length) {
      warn.push('TEST_MODE_ENABLED is true but TEST_EMAILS is empty - no address gets the fixed code, so nothing is affected.');
    } else {
      // Deliberately loud, and deliberately lists them: a fixed OTP left on
      // after a store review is a real weakness, and the only defence against
      // forgetting is saying so on every boot.
      warn.push(
        `TEST_MODE_ENABLED is ON - these addresses accept the fixed OTP ${env.testOtp}: `
        + `${env.testEmails.join(', ')}. Switch it off once the store review has passed.`
      );
    }
  }
  if (!env.emailLogoUrl && !env.publicApiUrl) {
    warn.push('Neither EMAIL_LOGO_URL nor PUBLIC_API_URL is set - the logo in emails falls back to the web app origin, which may not serve it.');
  }
  if (!env.turnUrls.length) {
    warn.push('TURN_URLS is not set - interview video falls back to STUN only and will fail behind strict NATs.');
  }
  if (pastedEnvKeys().length) {
    warn.push(
      `These variables still had their own name inside the value and were repaired: `
      + `${pastedEnvKeys().join(', ')}. It usually means a whole "KEY=value" line was `
      + `pasted into a dashboard's value box. Fix them at the source.`
    );
  }
  if (env.androidFingerprintsRejected.length) {
    warn.push(
      `ANDROID_SHA256_FINGERPRINTS has ${env.androidFingerprintsRejected.length} unusable `
      + `entr${env.androidFingerprintsRejected.length === 1 ? 'y' : 'ies'} - a fingerprint must be `
      + `32 colon-separated hex pairs. Got: "${env.androidFingerprintsRejected[0].slice(0, 60)}". `
      + `Android App Links cannot verify until this is right.`
    );
  }
  if (env.appLinksEnabled && !env.appScheme && !env.appLinkHost) {
    warn.push('APP_LINKS_ENABLED is true but neither APP_SCHEME nor APP_LINK_HOST is set - emailed links will always open the website.');
  }
  if (env.appLinksEnabled && !env.androidPackageName && !env.iosBundleId) {
    warn.push('APP_LINKS_ENABLED is true but ANDROID_PACKAGE_NAME / IOS_BUNDLE_ID are unset - the store fallback cannot be offered.');
  }
  if (env.supportBotEnabled && !env.azureKey && !env.groqApiKey && !env.anthropicKey
    && !env.geminiKey && !env.openaiKey && !env.copilotToken) {
    warn.push('The support assistant is enabled but no AI provider is configured - it will fall back to its scripted answers only.');
  }

  return warn;
}
