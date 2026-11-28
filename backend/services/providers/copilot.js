import os from 'node:os';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { CopilotClient } from '@github/copilot-sdk';
import { env } from '../../config/env.js';
import { ProviderError } from './anthropic.js';

/**
 * GitHub Copilot, through GitHub's official Copilot SDK.
 *
 * Copilot has no plain HTTP API. The SDK starts the Copilot runtime as a child
 * process and talks to it over JSON-RPC, signed in with a GitHub token whose
 * account has a Copilot plan. Each prompt counts against that plan's allowance
 * (premium requests); there is no per-token bill.
 *
 * One runtime is started on first use and shared. Every call gets its own
 * throwaway session with no tools, so the model can only answer in text: it
 * cannot read files, run commands or browse from this server.
 */

let clientPromise = null;

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      // The runtime keeps session state on disk. Keep it out of the home
      // directory and away from any Copilot CLI login on the same machine.
      const baseDirectory = path.join(os.tmpdir(), 'ai4recruit-copilot');
      mkdirSync(baseDirectory, { recursive: true });

      const client = new CopilotClient({
        // "empty" is the SDK's mode for multi-user servers: no ambient tools,
        // plugins or skills unless asked for.
        mode: 'empty',
        baseDirectory,
        gitHubToken: env.copilotToken,
        // Only the configured token - never a Copilot CLI or gh login that
        // happens to exist on the host.
        useLoggedInUser: false,
        logLevel: 'error',
      });
      await client.start();
      return client;
    })().catch(err => {
      // Let the next call try again rather than caching the failure.
      clientPromise = null;
      throw err;
    });
  }
  return clientPromise;
}

/** Stops the runtime child process. Called on server shutdown. */
export async function stopCopilot() {
  const pending = clientPromise;
  clientPromise = null;
  if (!pending) return;
  try {
    const client = await pending;
    await client.stop();
  } catch { /* already gone */ }
}

/**
 * @param {object} opts
 * @param {{role:'system'|'user'|'assistant', content:string}[]} opts.messages
 * @param {number} opts.timeoutMs
 * @param {string} [opts.model]
 */
export async function copilotChat({ messages, timeoutMs = 120_000, model }) {
  const resolvedModel = model || env.copilotModel;

  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const turns = messages.filter(m => m.role !== 'system');
  // A session takes one prompt per send. Every caller here sends a single user
  // turn; anything longer is folded into a transcript.
  const prompt = turns.length === 1
    ? String(turns[0].content ?? '')
    : turns.map(t => `${t.role === 'assistant' ? 'Assistant' : 'User'}: ${t.content}`).join('\n\n');

  let client;
  try {
    client = await getClient();
  } catch (err) {
    throw toProviderError(err, timeoutMs, resolvedModel);
  }

  const usage = { inputTokens: 0, outputTokens: 0 };
  let answeredBy = resolvedModel;
  let session;
  try {
    session = await client.createSession({
      model: resolvedModel,
      // No tools at all: question writing needs none, and this runs on a
      // server shared by every customer.
      availableTools: [],
      // Replace Copilot's coding-agent instructions with ours. Without a system
      // prompt of our own it would answer as a coding assistant.
      systemMessage: { mode: 'replace', content: system || 'You are a helpful assistant.' },
      onPermissionRequest: () => ({ kind: 'denied-by-rules', rules: [] }),
    });

    session.on('assistant.usage', (event) => {
      usage.inputTokens += event.data?.inputTokens || 0;
      usage.outputTokens += event.data?.outputTokens || 0;
      if (event.data?.responseModel || event.data?.model) answeredBy = event.data.responseModel || event.data.model;
    });

    const reply = await session.sendAndWait({ prompt }, timeoutMs);
    const content = String(reply?.data?.content ?? '').trim();
    if (!content) {
      throw new ProviderError('GitHub Copilot returned an empty response.', { retryable: true });
    }
    return { content, model: answeredBy, usage };
  } catch (err) {
    throw toProviderError(err, timeoutMs, resolvedModel);
  } finally {
    if (session) {
      const id = session.sessionId;
      await session.disconnect().catch(() => {});
      // Sessions are kept on disk by default; these are one-shot.
      await client.deleteSession(id).catch(() => {});
    }
  }
}

function toProviderError(err, timeoutMs, model) {
  if (err instanceof ProviderError) return err;
  const text = String(err?.message || err || '');

  if (/Copilot Requests/i.test(text)) {
    return new ProviderError(
      'The GitHub token cannot use Copilot. Edit it at github.com → Settings → Developer settings → Fine-grained tokens and add the "Copilot Requests" permission.',
      { status: 401 },
    );
  }
  if (/\b401\b|unauthori[sz]ed|authori[sz]ation error|credentials may be expired|bad credentials|not authenticated/i.test(text)) {
    return new ProviderError(
      'GitHub rejected the Copilot token. Check that GITHUB_COPILOT_TOKEN has not expired, has the "Copilot Requests" permission, and belongs to an account with a Copilot plan.',
      { status: 401 },
    );
  }
  if (/no.{0,20}copilot.{0,20}(subscription|access|seat|plan)|not.{0,20}(entitled|licensed)|\b403\b/i.test(text)) {
    return new ProviderError(
      'This GitHub account has no Copilot access. Give the account behind GITHUB_COPILOT_TOKEN a Copilot plan (or a Copilot Business seat).',
      { status: 403 },
    );
  }
  if (/quota|premium request|limit.{0,20}(reached|exceeded|exhausted)|out of (credits|requests)|\b402\b/i.test(text)) {
    return new ProviderError(
      'The Copilot allowance for this month is used up. Raise the premium-request budget on GitHub or pick another AI model.',
      { status: 402, outOfCredit: true },
    );
  }
  if (/model/i.test(text) && /not (found|available|supported|enabled)|unknown|invalid/i.test(text)) {
    return new ProviderError(
      `Copilot model "${model}" is not available to this account. Check GITHUB_COPILOT_MODEL (the admin AI page lists what the account can use).`,
      { status: 404 },
    );
  }
  if (/\b429\b|rate limit/i.test(text)) {
    return new ProviderError('GitHub Copilot rate limit reached. Wait a moment and try again.', { status: 429, retryable: true });
  }
  if (/timeout|timed out/i.test(text)) {
    return new ProviderError(`GitHub Copilot did not respond within ${Math.round(timeoutMs / 1000)}s.`, { retryable: true });
  }
  return new ProviderError(`GitHub Copilot error: ${text.slice(0, 300)}`, { retryable: /\b5\d\d\b|ECONN|socket|connection/i.test(text) });
}
