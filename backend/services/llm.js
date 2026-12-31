import { env } from '../config/env.js';
import { anthropicChat } from './providers/anthropic.js';
import { copilotChat } from './providers/copilot.js';
import { ourUsage } from './aiUsage.js';
import { clientUsage, describeKey, readClientKeys } from './clientAi.js';
import { currentDeployment } from '../data/tenant.js';

/**
 * One place that talks to a language model, so the rest of the codebase does
 * not care which vendor is configured.
 *
 * Several providers can be configured at once. A recruiter picks one when
 * generating questions; everything else (JD reading, code review, the support
 * bot) uses the default. Every call is metered in aiUsage.js so the admin can
 * see what each provider has used.
 *
 * A client's own address may have AI keys of its own (clientAi.js). Then only
 * those are used there, and it is their usage that is counted, not ours.
 */

/* ── Provider registry ──────────────────────────────────────────────────── */

// Order is the fallback order for the default when nothing else decides it.
// Azure stays first so existing deployments keep behaving as before.
const PROVIDERS = {
  azure: {
    label: 'Azure OpenAI',
    configured: () => !!(env.azureKey && env.azureEndpoint),
    model: () => env.azureModel,
  },
  anthropic: {
    label: 'Claude (Anthropic)',
    configured: () => !!env.anthropicKey,
    model: () => env.anthropicModel,
  },
  gemini: {
    label: 'Google Gemini',
    configured: () => !!env.geminiKey,
    model: () => env.geminiModel,
    // Google's OpenAI-compatible surface, so it shares the fetch path below.
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    key: () => env.geminiKey,
  },
  openai: {
    label: 'OpenAI',
    configured: () => !!env.openaiKey,
    model: () => env.openaiModel,
    url: 'https://api.openai.com/v1/chat/completions',
    key: () => env.openaiKey,
  },
  // Through GitHub's Copilot SDK (providers/copilot.js), billed to the token
  // owner's Copilot plan. (GitHub Models, the old HTTP route, was retired on
  // 30 July 2026.)
  copilot: {
    label: 'GitHub Copilot',
    configured: () => !!env.copilotToken,
    model: () => env.copilotModel,
  },
  groq: {
    label: 'Groq',
    configured: () => !!env.groqApiKey,
    model: () => env.groqModelQuestions,
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => env.groqApiKey,
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS);

export function providerLabel(id) {
  return PROVIDERS[id]?.label || id;
}

/** Every known provider, configured or not, for the admin page. */
export function allProviders() {
  return PROVIDER_IDS.map(id => ({
    id,
    label: PROVIDERS[id].label,
    configured: PROVIDERS[id].configured(),
    model: PROVIDERS[id].model() || '',
  }));
}

/** Providers a client can bring a key for. Copilot is tied to our own token. */
export const CLIENT_PROVIDERS = ['openai', 'anthropic', 'gemini', 'azure', 'groq'];

/** Our own AZURE_OPENAI_API_VERSION is for our resource, so a client's never depends on it. */
const CLIENT_AZURE_VERSION = '2024-10-21';

/** The model a client's key uses when none is named. An Azure model is a deployment name only they know. */
export const clientDefaultModel = (id) => (id === 'azure' ? '' : PROVIDERS[id].model());

/**
 * The AI accounts in use here: the client domain's own keys once it has any,
 * ours otherwise. Never a mix: a client with keys is not billed to us, and our
 * site is not billed to them.
 */
async function accounts(deployment = currentDeployment()) {
  const keys = await readClientKeys(deployment);
  if (Object.keys(keys).length) {
    return {
      keys,
      usage: clientUsage(deployment),
      configured: id => !!keys[id],
      model: id => keys[id].model,
      preferred: null,
      last: () => PROVIDER_IDS.find(id => keys[id]),
    };
  }
  return {
    keys: null,
    usage: ourUsage,
    configured: id => !!PROVIDERS[id]?.configured(),
    model: id => PROVIDERS[id].model() || '',
    preferred: env.aiDefaultProvider,
    last: activeProvider,
  };
}

/** Admin choice, then AI_DEFAULT_PROVIDER for our own keys, then the registry order. */
async function defaultOf(acc) {
  const settings = await acc.usage.getSettings();
  const usable = (id) => id && acc.configured(id) && !settings.disabled.includes(id);
  return [settings.defaultProvider, acc.preferred].find(usable) || PROVIDER_IDS.find(usable) || acc.last();
}

/** The AI usage page of one client: every provider it can have a key for, as on our own page. */
export async function clientAiOverview(deployment) {
  const acc = await accounts(deployment);
  const keys = acc.keys || {};
  const rows = CLIENT_PROVIDERS.map(id => ({
    id,
    label: PROVIDERS[id].label,
    configured: !!keys[id],
    model: keys[id]?.model || '',
    defaultModel: clientDefaultModel(id),
    needsEndpoint: id === 'azure',
    key: keys[id] ? describeKey(keys[id]) : null,
  }));
  return clientUsage(deployment).overview(rows, acc.keys ? await defaultOf(acc) : null);
}

/**
 * The default chosen from the environment alone. Synchronous, for the boot log
 * and for the "is any AI configured at all" checks.
 */
export function activeProvider() {
  const preferred = env.aiDefaultProvider;
  if (preferred && PROVIDERS[preferred]?.configured()) return preferred;
  return PROVIDER_IDS.find(id => PROVIDERS[id].configured()) || null;
}

export function isLlmConfigured() {
  return activeProvider() !== null;
}

/**
 * Providers a recruiter may choose from: configured, and not switched off by
 * the admin. The default comes first.
 */
export async function availableProviders() {
  const acc = await accounts();
  const [settings, def] = await Promise.all([acc.usage.getSettings(), defaultOf(acc)]);
  const list = PROVIDER_IDS
    .filter(id => acc.configured(id) && !settings.disabled.includes(id))
    .map(id => ({ id, label: PROVIDERS[id].label, model: acc.model(id) }));
  return {
    providers: list.sort((a, b) => (a.id === def ? -1 : b.id === def ? 1 : 0)),
    defaultProvider: def,
  };
}

export const defaultProvider = async () => defaultOf(await accounts());

/**
 * Turns a requested provider into the one that will actually run. An unknown,
 * unconfigured or disabled request falls back to the default rather than
 * failing, because the recruiter's form may be older than an admin change.
 */
export const resolveProvider = async (requested) => resolveIn(await accounts(), requested);

async function resolveIn(acc, requested) {
  const settings = await acc.usage.getSettings();
  if (requested && acc.configured(requested) && !settings.disabled.includes(requested)) return requested;
  const def = await defaultOf(acc);
  if (!def) throw new LlmNotConfiguredError();
  return def;
}

/**
 * Whether a provider can be sent images as { type: 'image_url' } parts.
 * Copilot (folded into a text transcript) and Groq's default text model cannot,
 * so they get the text alone.
 */
export function supportsImages(id) {
  return ['azure', 'openai', 'gemini', 'anthropic'].includes(id);
}

/** "claude-opus-5-5 (Claude (Anthropic))" - for the AI disclosure document. */
export function modelLabel(id) {
  const p = PROVIDERS[id];
  if (!p) return 'an AI model';
  return p.model() ? `${p.model()} (${p.label})` : p.label;
}

/** The client's own model for the AI disclosure document, or null when ours is used. */
export async function ownModelLabel() {
  const acc = await accounts();
  if (!acc.keys) return null;
  const id = await defaultOf(acc);
  return `${acc.model(id)} (${PROVIDERS[id].label})`;
}

export class LlmNotConfiguredError extends Error {
  constructor() {
    super(
      'No AI provider is configured. Set one of ANTHROPIC_API_KEY, GEMINI_API_KEY, ' +
      'AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, OPENAI_API_KEY, GITHUB_COPILOT_TOKEN ' +
      'or GROQ_API_KEY in backend/.env and restart the server.'
    );
    this.status = 503;
  }
}

/* ── Endpoint construction ──────────────────────────────────────────────── */

function azureRequest(model, own) {
  const base = (own?.endpoint || env.azureEndpoint).replace(/\/+$/, '');
  const version = own ? CLIENT_AZURE_VERSION : env.azureApiVersion;

  // Azure exposes two shapes. Newer AI Foundry resources hand you an endpoint
  // that already ends in /openai/v1, which behaves like the OpenAI API and
  // takes the model in the body. Classic Azure OpenAI resources need the
  // deployment name in the path plus an api-version query parameter.
  if (/\/openai\/v1$/.test(base)) {
    return { url: `${base}/chat/completions`, includeModelInBody: true };
  }
  if (/\/openai$/.test(base)) {
    return {
      url: `${base}/deployments/${encodeURIComponent(model)}/chat/completions?api-version=${version}`,
      includeModelInBody: false,
    };
  }
  return {
    url: `${base}/openai/deployments/${encodeURIComponent(model)}/chat/completions?api-version=${version}`,
    includeModelInBody: false,
  };
}

/* ── Reasoning-model quirks ─────────────────────────────────────────────── */

// Models that emit a chain-of-thought block and reject the usual sampling
// parameters. Matched loosely because deployment names are user-chosen.
const REASONING_MODEL_RE = /(reasoning|^o[1-4]\b|^o[1-4]-|deepseek-r|qwq|thinking)/i;

// Deployment names are user-chosen, so pattern matching cannot be exhaustive.
// Anything the provider tells us at runtime is a reasoning model gets added
// here so subsequent calls in this process skip the unsupported parameters.
const REASONING_OVERRIDES = new Set();

function isReasoningModel(model) {
  const name = String(model || '');
  return REASONING_OVERRIDES.has(name) || REASONING_MODEL_RE.test(name);
}

/**
 * Removes a model's visible thinking before any parsing happens. Phi-4-reasoning
 * and similar models wrap their scratchpad in <think> tags; that text is full of
 * brackets and braces, so leaving it in place breaks JSON extraction.
 */
export function stripReasoning(text) {
  let out = String(text ?? '');
  out = out.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '');
  // An unterminated block means the response was cut off mid-thought; drop
  // everything from the opening tag onward rather than trying to parse it.
  out = out.replace(/<(think|thinking|reasoning)>[\s\S]*$/i, '');
  out = out.replace(/^[\s\S]*?<\/(think|thinking|reasoning)>/i, '');
  return out.trim();
}

/** Strips ```json fences that models add despite being told not to. */
function stripFences(text) {
  return String(text ?? '')
    .replace(/^\s*```(?:json|javascript|js)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
}

/* ── Robust JSON extraction ─────────────────────────────────────────────── */

/**
 * Finds the first complete JSON value of the requested kind by tracking bracket
 * depth while respecting string literals and escapes. The previous regex
 * (`/\[[\s\S]*\]/`) matched from the first bracket to the last one anywhere in
 * the response, which silently captured prose and unbalanced fragments.
 */
function extractBalanced(text, open, close) {
  const start = text.indexOf(open);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;

    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Parses model output into JSON, tolerating thinking blocks, code fences and
 * surrounding commentary.
 *
 * @param {'array'|'object'} kind
 */
export function parseJsonResponse(raw, kind = 'array') {
  const cleaned = stripFences(stripReasoning(raw));
  if (!cleaned) throw new Error('The AI returned an empty response.');

  // Fast path: the model did as it was told.
  try {
    const direct = JSON.parse(cleaned);
    if (kind === 'array' ? Array.isArray(direct) : direct && typeof direct === 'object') {
      return direct;
    }
  } catch { /* fall through to extraction */ }

  const [open, close] = kind === 'array' ? ['[', ']'] : ['{', '}'];
  const candidate = extractBalanced(cleaned, open, close);
  if (!candidate) {
    throw new Error(`The AI response did not contain a JSON ${kind}.`);
  }

  try {
    return JSON.parse(candidate);
  } catch (err) {
    throw new Error(`The AI returned malformed JSON: ${err.message}`);
  }
}

/* ── Chat completion ────────────────────────────────────────────────────── */

function buildBody({ model, messages, temperature, maxTokens, jsonMode, useCompletionTokenParam }) {
  const body = { messages };

  if (!isReasoningModel(model)) {
    // Reasoning deployments reject any temperature other than the default.
    body.temperature = temperature;
  }

  // Reasoning models bill their thinking against the completion budget, so they
  // need a much larger allowance and a differently-named parameter.
  const budget = isReasoningModel(model) ? Math.max(maxTokens, 8000) : maxTokens;
  if (useCompletionTokenParam || isReasoningModel(model)) {
    body.max_completion_tokens = budget;
  } else {
    body.max_tokens = budget;
  }

  if (jsonMode && !isReasoningModel(model)) {
    body.response_format = { type: 'json_object' };
  }

  return body;
}

async function callOnce({ url, headers, body, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends a chat completion and returns the assistant's text.
 *
 * `provider` is optional: omitted, unknown or disabled means the default.
 * `model` is only honoured when the call lands on the provider the environment
 * configures as primary, because that is the provider those model names (e.g.
 * SUPPORT_BOT_MODEL) were written for. `modelFor` names a model per provider
 * and always applies to its own provider.
 */
export async function chat(opts = {}) {
  return (await chatWithMeta(opts)).content;
}

/** Same as chat(), plus which provider and model actually answered. */
export async function chatWithMeta({
  messages,
  model,
  modelFor,
  provider: requested,
  temperature = 0.7,
  maxTokens = 4000,
  jsonMode = false,
  timeoutMs = 90_000,
  retries = 2,
} = {}) {
  const request = { messages, temperature, maxTokens, jsonMode, timeoutMs, retries };

  const acc = await accounts();
  const provider = await resolveIn(acc, requested);
  // Never falls back to our keys: a client whose own key fails is told so,
  // rather than having the work land on our bill unnoticed.
  if (acc.keys) return chatOnClientKey(acc.usage, acc.keys[provider], request);

  const resolvedModelName = modelFor?.[provider]
    || (model && provider === activeProvider() ? model : PROVIDERS[provider].model());

  try {
    const result = await send({ provider, model: resolvedModelName, ...request });
    ourUsage.recordUsage(provider, result.model || resolvedModelName, result.usage);
    return { content: result.content, provider, model: result.model || resolvedModelName };
  } catch (err) {
    ourUsage.recordFailure(provider, err);
    throw err;
  }
}

/** One completion from one provider. `own` is a client's key, used instead of ours. */
function send({ provider, model, own, messages, temperature, maxTokens, jsonMode, timeoutMs, retries }) {
  if (provider === 'anthropic') {
    return withRetries(
      () => anthropicChat({ messages, maxTokens, timeoutMs: Math.max(timeoutMs, 120_000), model, apiKey: own?.apiKey }),
      retries,
    );
  }
  if (provider === 'copilot') {
    return withRetries(() => copilotChat({ messages, timeoutMs: Math.max(timeoutMs, 120_000), model }), retries);
  }
  return openAiCompatibleChat({ provider, messages, model, temperature, maxTokens, jsonMode, timeoutMs, retries, own });
}

/**
 * Runs a completion on a client's own key and counts it as theirs. The model
 * names in our own settings are for our accounts, so only theirs is used.
 */
async function chatOnClientKey(usage, own, request, { trying = false } = {}) {
  try {
    const result = await send({ provider: own.provider, model: own.model, own, ...request });
    usage.recordUsage(own.provider, result.model || own.model, result.usage);
    return { content: result.content, provider: own.provider, model: result.model || own.model };
  } catch (err) {
    const problem = clientKeyError(err, own, trying);
    if (!trying) usage.recordFailure(own.provider, problem);
    throw problem;
  }
}

/** Provider errors name our settings; on a client's key they have to name theirs. */
function clientKeyError(err, own, trying) {
  const label = PROVIDERS[own.provider].label;
  // Whoever is adding the key is already on that page.
  const where = trying ? '' : ' The site admin can change it under AI usage in the admin panel.';
  // 409, not the provider's own 401: to the app that would mean "sign in again".
  const say = (text) => Object.assign(new Error(text), { status: 409, outOfCredit: err.outOfCredit === true, notFound: err.status === 404 });
  if (err.outOfCredit) return say(`Your ${label} account has run out of credit or quota. Top it up with ${label}.`);
  if (err.status === 401 || err.status === 403 || /rejected the credentials/.test(err.message)) return say(`${label} did not accept your AI key, or the key may not use "${own.model}".${where}`);
  if (err.status === 404 && own.endpoint) {
    return say(`${label} has no deployment called "${own.model}" at ${new URL(own.endpoint).host}. Copy its name from Deployments in Azure AI Foundry, and the endpoint from the same resource.${where}`);
  }
  if (err.status === 404) return say(`Your ${label} account has no model called "${own.model}".${where}`);
  // fetch() puts the network error behind its own in `cause`.
  if (own.endpoint && err.cause) {
    return say(`There is no answer from ${new URL(own.endpoint).host}. Check the Azure endpoint.${where}`);
  }
  return err;
}

/**
 * Checks a key before it is saved, with one very short completion. Throws an
 * error the client's admin can act on.
 *
 * Azure answers on two kinds of address, and which one a resource has depends
 * on its age, not on what the admin pasted. The newer one is tried first; the
 * key comes back with the address that answered, for saving.
 */
export async function testClientKey(usage, own) {
  if (own.provider !== 'azure') return tryClientKey(usage, own);
  try {
    return await tryClientKey(usage, { ...own, endpoint: `${own.endpoint}/openai/v1` });
  } catch (err) {
    if (!err.notFound) throw err;
    return tryClientKey(usage, own);
  }
}

async function tryClientKey(usage, own) {
  await chatOnClientKey(usage, own, {
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
    // Room for models that think first; the answer itself is one word.
    maxTokens: 2000,
    temperature: 0,
    jsonMode: false,
    timeoutMs: 40_000,
    // These also cover the request-shape corrections in openAiCompatibleChat.
    retries: 3,
  }, { trying: true });
  return own;
}

async function withRetries(fn, retries) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!err?.retryable || attempt === retries) throw err;
      await backoff(attempt, err.status === 429 ? 2000 : 600);
    }
  }
  throw lastError;
}

/**
 * Azure, OpenAI, Gemini and Groq all accept the OpenAI
 * chat-completions request, so they share one path that differs only in URL,
 * auth header and a few model quirks.
 */
async function openAiCompatibleChat({ provider, messages, model, temperature, maxTokens, jsonMode, timeoutMs, retries, own }) {
  let url;
  let headers;
  let bodyModel;

  if (provider === 'azure') {
    const target = azureRequest(model, own);
    const key = own?.apiKey || env.azureKey;
    url = target.url;
    headers = {
      'Content-Type': 'application/json',
      // Classic Azure uses api-key; the v1 surface accepts a bearer token.
      // Sending both keeps one code path working against either shape.
      'api-key': key,
      Authorization: `Bearer ${key}`,
    };
    // On the classic surface the deployment is already in the URL and must not
    // also appear in the body.
    bodyModel = target.includeModelInBody ? model : undefined;
  } else {
    const p = PROVIDERS[provider];
    url = p.url;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${own?.apiKey || p.key()}` };
    bodyModel = model;
  }

  let useCompletionTokenParam = false;
  let allowJsonMode = jsonMode;
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const body = buildBody({
      model,
      messages,
      temperature,
      maxTokens,
      jsonMode: allowJsonMode,
      useCompletionTokenParam,
    });
    if (bodyModel) body.model = bodyModel;

    let result;
    try {
      result = await callOnce({ url, headers, body, timeoutMs });
    } catch (err) {
      lastError = err.name === 'AbortError'
        ? new Error(`${providerLabel(provider)} did not respond within ${Math.round(timeoutMs / 1000)}s.`)
        : err;
      if (attempt < retries) { await backoff(attempt); continue; }
      throw lastError;
    }

    if (result.ok) {
      const data = safeJson(result.text);
      const content = data?.choices?.[0]?.message?.content;

      if (typeof content === 'string' && content.trim()) {
        return {
          content,
          model: data?.model || model,
          usage: {
            inputTokens: data?.usage?.prompt_tokens || 0,
            outputTokens: data?.usage?.completion_tokens || 0,
          },
        };
      }

      // A reasoning model that spends its whole budget thinking returns an
      // empty message with finish_reason "length" - say so plainly rather than
      // reporting a generic parse failure.
      const finish = data?.choices?.[0]?.finish_reason;
      lastError = new Error(
        finish === 'length'
          ? 'The AI used its entire token budget on reasoning and returned nothing. Increase the budget or use a non-reasoning model.'
          : 'The AI returned an empty response.'
      );
      if (attempt < retries) { await backoff(attempt); continue; }
      throw lastError;
    }

    // ── Recoverable request-shape errors: adjust and retry immediately ──
    const detail = result.text || '';

    if (/max_tokens/i.test(detail) && /max_completion_tokens|not supported|unsupported/i.test(detail) && !useCompletionTokenParam) {
      useCompletionTokenParam = true;
      continue;
    }
    if (/response_format|json_object/i.test(detail) && allowJsonMode) {
      allowJsonMode = false;
      continue;
    }
    if (/temperature/i.test(detail) && /unsupported|not supported|does not support/i.test(detail)) {
      // Force the reasoning path, which omits temperature entirely.
      REASONING_OVERRIDES.add(model);
      continue;
    }

    lastError = describeProviderError(provider, result.status, detail);

    // 429 and 5xx are worth waiting out; 4xx configuration errors are not.
    // Neither is a 429 that means the balance is gone.
    const retryable = (result.status === 429 && !lastError.outOfCredit) || result.status >= 500;
    if (retryable && attempt < retries) { await backoff(attempt, result.status === 429 ? 2000 : 600); continue; }
    throw lastError;
  }

  throw lastError || new Error('The AI request failed.');
}

function backoff(attempt, base = 400) {
  return new Promise(r => setTimeout(r, base * Math.pow(2, attempt) + Math.random() * 200));
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/** Turns a provider error body into an Error a recruiter or admin can act on. */
function describeProviderError(provider, status, detail) {
  const parsed = safeJson(detail);
  const body = Array.isArray(parsed) ? parsed[0] : parsed; // Gemini can wrap errors in an array
  const message = body?.error?.message || body?.message || String(detail).slice(0, 400);
  const code = body?.error?.code || body?.error?.status || '';
  const label = providerLabel(provider);
  const fail = (text, extra = {}) => Object.assign(new Error(text), { status, ...extra });

  // OpenAI says insufficient_quota; others word it as billing or credit.
  if (/insufficient_quota|exceeded your current quota|credit balance|billing|payment required/i.test(`${code} ${message}`) || status === 402) {
    return fail(`${label} has run out of credit or quota. Top up the account, or pick another AI model. (${message.slice(0, 160)})`, { outOfCredit: true });
  }
  // Gemini answers a bad key with a 400 rather than a 401.
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(message))) {
    return fail(`${label} rejected the credentials (${status}). Check the API key${provider === 'azure' ? ' and endpoint' : ''} in backend/.env.`);
  }
  if (status === 404) {
    return provider === 'azure'
      ? fail(`Azure OpenAI returned 404. The deployment name in AZURE_OPENAI_MODEL must match a deployment that exists on this resource, and AZURE_OPENAI_ENDPOINT must be the resource endpoint. Details: ${message}`)
      : fail(`${label} returned 404 - the model name may be wrong. Details: ${message}`);
  }
  if (status === 429) {
    return fail(`${label} rate limit reached. Wait a moment and try again.`);
  }
  return fail(`${label} error ${status}: ${message}`);
}
