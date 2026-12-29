import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env.js';

/**
 * Claude, through the official Anthropic SDK.
 *
 * Kept apart from llm.js because every other provider there speaks the
 * OpenAI chat-completions shape over fetch; Claude has its own Messages API and
 * SDK, and mixing the two in one function made both harder to read.
 *
 * Returns the same { content, usage } shape the other providers do, so the
 * router in llm.js can meter every provider the same way.
 */

let client = null;
/** Our own client, or one for a key a client domain has added (services/clientAi.js). */
function getClient(apiKey) {
  if (apiKey) return new Anthropic({ apiKey, maxRetries: 1 });
  if (!client) {
    client = new Anthropic({
      apiKey: env.anthropicKey,
      // llm.js owns retries and the overall deadline, so the SDK should not
      // multiply them.
      maxRetries: 1,
    });
  }
  return client;
}

/** Thrown for errors a recruiter or admin can act on, with a readable message. */
export class ProviderError extends Error {
  constructor(message, { status, retryable = false, outOfCredit = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    this.outOfCredit = outOfCredit;
  }
}

/**
 * Message content in the shape the rest of the app uses - a string, or the
 * OpenAI-style list of { type: 'text' } and { type: 'image_url' } parts that
 * answer grading sends with a candidate's photos - as Messages API blocks.
 */
function toAnthropicContent(content) {
  if (!Array.isArray(content)) return String(content ?? '');
  return content.map((part) => {
    if (part?.type === 'image_url') {
      const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(part.image_url?.url || '');
      if (match) return { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } };
      return { type: 'text', text: '[image could not be attached]' };
    }
    return { type: 'text', text: String(part?.text ?? '') };
  });
}

/**
 * @param {object} opts
 * @param {{role:'system'|'user'|'assistant', content:string|object[]}[]} opts.messages
 * @param {number} opts.maxTokens   output allowance for the visible answer
 * @param {number} opts.timeoutMs
 * @param {string} [opts.apiKey]    a client's own key, instead of ours
 */
export async function anthropicChat({ messages, maxTokens = 4000, timeoutMs = 120_000, model, apiKey }) {
  const resolvedModel = model || env.anthropicModel;

  // The Messages API takes the system prompt separately and only user and
  // assistant turns in `messages`.
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const turns = messages
    .filter(m => m.role !== 'system')
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: toAnthropicContent(m.content) }));

  const params = {
    model: resolvedModel,
    // Current Claude models always think before answering, and that thinking is
    // billed against max_tokens. The callers size maxTokens for the answer
    // alone, so leave generous room on top.
    max_tokens: Math.max(16_000, maxTokens * 2),
    // Question writing is routine work for these models; medium keeps it quick
    // and the spend predictable. No temperature: current models reject it.
    output_config: { effort: 'medium' },
    messages: turns,
    // If Claude's safety filter declines a request (rare for interview
    // questions), the API retries it on a suitable fallback model inside the
    // same call instead of failing the whole generation.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  if (system) params.system = system;

  let message;
  try {
    // Streaming keeps a long generation from tripping an HTTP timeout;
    // finalMessage() collects it into one response.
    message = await getClient(apiKey).beta.messages
      .stream(params, { timeout: timeoutMs })
      .finalMessage();
  } catch (err) {
    throw toProviderError(err, timeoutMs);
  }

  if (message.stop_reason === 'refusal') {
    throw new ProviderError('Claude declined to write these questions. Try rephrasing the skill or focus area, or pick another AI model.', { status: 200 });
  }

  const content = (message.content || [])
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('')
    .trim();

  if (!content) {
    throw new ProviderError(
      message.stop_reason === 'max_tokens'
        ? 'Claude ran out of room before finishing. Ask for fewer questions per skill and try again.'
        : 'Claude returned an empty response.',
      { retryable: message.stop_reason !== 'max_tokens' },
    );
  }

  return {
    content,
    model: message.model || resolvedModel,
    usage: {
      inputTokens: (message.usage?.input_tokens || 0)
        + (message.usage?.cache_creation_input_tokens || 0)
        + (message.usage?.cache_read_input_tokens || 0),
      // Includes thinking tokens, which are billed as output.
      outputTokens: message.usage?.output_tokens || 0,
    },
  };
}

function toProviderError(err, timeoutMs) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new ProviderError(`Claude did not respond within ${Math.round(timeoutMs / 1000)}s.`, { retryable: true });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ProviderError('Could not reach the Claude API. Check the server\'s internet connection.', { retryable: true });
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return new ProviderError('Claude rejected the API key (401). Check ANTHROPIC_API_KEY in backend/.env.', { status: 401 });
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError('This Claude API key is not allowed to use that model (403). Check ANTHROPIC_MODEL or the key\'s workspace.', { status: 403 });
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new ProviderError(`Claude model "${env.anthropicModel}" was not found (404). Check ANTHROPIC_MODEL in backend/.env.`, { status: 404 });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new ProviderError('Claude rate limit reached. Wait a moment and try again.', { status: 429, retryable: true });
  }
  if (err instanceof Anthropic.BadRequestError) {
    const detail = err.error?.error?.message || err.message || '';
    // A prepaid balance that has run out comes back as a 400 whose message
    // mentions the credit balance. Flag it so the admin page can say so.
    if (/credit balance/i.test(detail)) {
      return new ProviderError('Claude credit balance is too low. Add credits at console.anthropic.com → Billing.', { status: 400, outOfCredit: true });
    }
    return new ProviderError(`Claude rejected the request: ${detail.slice(0, 300)}`, { status: 400 });
  }
  if (err instanceof Anthropic.InternalServerError) {
    return new ProviderError('Claude is temporarily unavailable. Try again in a minute.', { status: err.status, retryable: true });
  }
  if (err instanceof Anthropic.APIError) {
    return new ProviderError(`Claude error ${err.status ?? ''}: ${String(err.message).slice(0, 300)}`, { status: err.status, retryable: (err.status ?? 0) >= 500 });
  }
  return err instanceof Error ? err : new Error(String(err));
}
