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

  // OpenRouter — OpenAI-compatible gateway to open-source models.
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'nvidia/nemotron-nano-9b-v2:free',

  judge0Url: process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com',
  judge0Key: process.env.JUDGE0_API_KEY || '',

  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'AI4RECRUIT <onboarding@resend.dev>',

  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripePriceGrowth: process.env.STRIPE_PRICE_GROWTH || '',
  stripePriceScale: process.env.STRIPE_PRICE_SCALE || '',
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
  if (!hasAzure && !env.openrouterApiKey && !env.groqApiKey) {
    warn.push('No AI provider configured (set AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, or OPENROUTER_API_KEY, or GROQ_API_KEY) — question generation and code review are disabled.');
  }
  if (env.azureKey && !env.azureEndpoint) {
    warn.push('AZURE_OPENAI_API_KEY is set but AZURE_OPENAI_ENDPOINT is missing — Azure will not be used.');
  }
  if (!env.judge0Key) warn.push('JUDGE0_API_KEY is not set — code challenges cannot be executed.');
  if (!env.resendApiKey) warn.push('RESEND_API_KEY is not set — no email will be delivered (candidate verification codes, invites, offers).');
  if (!env.stripeSecretKey) warn.push('STRIPE_SECRET_KEY is not set — billing checkout is disabled.');
  return warn;
}
