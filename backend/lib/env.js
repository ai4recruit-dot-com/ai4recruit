// Central environment handling. Validates on boot so the server fails loudly
// at startup instead of throwing 500s on the first request.

const REQUIRED = ['JWT_SECRET', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || '',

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

  judge0Url: process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com',
  judge0Key: process.env.JUDGE0_API_KEY || '',

  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'AI4RECRUIT <hr@ai4sees.com>',

  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripePriceGrowth: process.env.STRIPE_PRICE_GROWTH || '',
  stripePriceScale: process.env.STRIPE_PRICE_SCALE || '',

  // Razorpay — the active payment provider. The key id is safe to expose to
  // the browser (Checkout needs it); the secret signs and verifies orders and
  // must never leave the server.
  razorpayKeyId: process.env.RAZORPAY_API_KEY || process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_API_SECRET || process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',

  // ── Admin panel ────────────────────────────────────────────────────────
  // A single shared secret that gates admin *registration* only. There is no
  // self-serve admin signup: creating an admin requires this token in an
  // Authorization header, so possession of the server's environment is the
  // prerequisite for minting one. It is never accepted for anything else.
  adminRegistrationToken: process.env.ADMIN_TOKEN || '',
  // Admin sessions are shorter than recruiter ones — the blast radius of a
  // stolen admin token is every customer record.
  adminSessionTtl: process.env.ADMIN_SESSION_TTL || '8h',

  // Optional override for the origin handed to the browser for WebSockets.
  // Set it when the API sits behind a proxy that rewrites Host.
  publicApiUrl: process.env.PUBLIC_API_URL || '',

  // WebRTC. Google's public STUN is enough for same-network calls, but a
  // symmetric NAT on either side needs a TURN relay — without one the
  // interview room connects the socket and then shows two black tiles.
  turnUrls: (process.env.TURN_URLS || '').split(',').map(s => s.trim()).filter(Boolean),
  turnUsername: process.env.TURN_USERNAME || '',
  turnCredential: process.env.TURN_CREDENTIAL || '',
};

// Comma-separated list so staging + production + local can all be allowed.
export const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map(s => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const primaryFrontendUrl = allowedOrigins[0] || 'http://localhost:3000';

export const isProd = env.nodeEnv === 'production';

/** Throws if anything required is missing. Called once from server.js. */
export function assertEnv() {
  const missing = REQUIRED.filter(k => !process.env[k]);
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
    warn.push('AZURE_OPENAI_MODEL is not set — it must be your deployment name, not the base model name.');
  }
  if (!hasAzure && !env.groqApiKey) {
    warn.push('No AI provider configured (set AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, or GROQ_API_KEY) — question generation and code review are disabled.');
  }
  if (env.azureKey && !env.azureEndpoint) {
    warn.push('AZURE_OPENAI_API_KEY is set but AZURE_OPENAI_ENDPOINT is missing — Azure will not be used.');
  }
  if (!env.judge0Key) warn.push('JUDGE0_API_KEY is not set — code challenges cannot be executed.');
  if (!env.resendApiKey) warn.push('RESEND_API_KEY is not set — no email will be delivered (candidate verification codes, invites, offers).');
  if (!env.razorpayKeyId || !env.razorpayKeySecret) {
    warn.push('RAZORPAY_API_KEY / RAZORPAY_API_SECRET are not set — plan upgrades are disabled.');
  } else if (!env.razorpayWebhookSecret) {
    warn.push('RAZORPAY_WEBHOOK_SECRET is not set — webhook events will be rejected; upgrades still work via client-side verification.');
  }
  if (!env.adminRegistrationToken) {
    warn.push('ADMIN_TOKEN is not set — no new admin can be registered. Set it to a 32+ char secret to enable POST /api/admin/register.');
  } else if (env.adminRegistrationToken.length < 32) {
    warn.push('ADMIN_TOKEN is shorter than 32 characters — it is the only thing standing between the internet and an admin account.');
  }
  if (!env.turnUrls.length) {
    warn.push('TURN_URLS is not set — interview video falls back to STUN only and will fail behind strict NATs.');
  }
  if (!env.stripeSecretKey) warn.push('STRIPE_SECRET_KEY is not set — the legacy Stripe checkout is disabled.');
  return warn;
}
