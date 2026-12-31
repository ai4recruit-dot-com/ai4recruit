// A client's AI keys and usage, for the two panels that show them: the client's
// own (/api/client-admin/ai) and the super admin's page for that client domain
// (/api/admin/deployments/:id/ai). Each handler gets { deployment, by }.

import { rateLimit } from '../middleware/rateLimit.js';
import { badRequest, optionalString, requireOneOf } from '../shared/validate.js';
import { readClientKeys, removeClientKey, saveClientKey, clientUsage } from '../services/clientAi.js';
import { CLIENT_PROVIDERS, clientAiOverview, clientDefaultModel, testClientKey } from '../services/llm.js';

/** Each try costs a call to the provider. */
export const aiKeyLimiter = rateLimit({
  name: 'client-ai-key', max: 30, windowSeconds: 60 * 60, keyFn: req => req.client?.deployment.id || String(req.params.id),
});

// An Azure key comes with an address our server then calls, so it must be Azure's.
const AZURE_HOST = /^[a-z0-9-]+\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/;

/** The resource's address, without the path: testClientKey finds the right one. */
function azureOrigin(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw badRequest('Enter the Azure endpoint, e.g. https://your-resource.openai.azure.com');
  }
  if (url.protocol !== 'https:' || url.port || url.username || !AZURE_HOST.test(url.hostname)) {
    throw badRequest('The endpoint must be your Azure address, e.g. https://your-resource.openai.azure.com');
  }
  return url.origin;
}

const send = async (res, deployment) => res.json({ providers: await clientAiOverview(deployment) });

export const clientAi = {
  view: (req, res, { deployment }) => send(res, deployment),

  /** One change at a time: { defaultProvider } or { provider, enabled?, balanceUsd?, price? }. */
  async update(req, res, { deployment }) {
    try {
      await clientUsage(deployment).update(req.body || {}, CLIENT_PROVIDERS);
    } catch (err) {
      if (err.status === 400) throw badRequest(err.message);
      throw err;
    }
    return send(res, deployment);
  },

  /**
   * Body: { provider, apiKey, model, endpoint }. Tried with the provider before
   * it is saved. A blank apiKey keeps the stored one, to change only the model.
   */
  async saveKey(req, res, { deployment, by }) {
    const provider = requireOneOf(req.body?.provider, 'AI provider', CLIENT_PROVIDERS);
    const model = optionalString(req.body.model, 'Model', { max: 100 }) || clientDefaultModel(provider);
    if (!model) throw badRequest('Enter the name of your Azure deployment as the model.');
    if (!/^[\w.:/-]+$/.test(model)) throw badRequest('That model name has characters a model name cannot have.');
    const endpoint = provider === 'azure' ? azureOrigin(req.body.endpoint) : null;

    let apiKey = optionalString(req.body.apiKey, 'API key', { max: 400 });
    if (!apiKey) {
      const stored = (await readClientKeys(deployment))[provider];
      // Never sent to another address than the one it was given for.
      if (stored && (!endpoint || new URL(stored.endpoint).origin === endpoint)) apiKey = stored.apiKey;
    }
    if (!apiKey) throw badRequest('Enter the API key.');
    if (!/^[\x21-\x7e]{8,}$/.test(apiKey)) throw badRequest('That does not look like an API key. Copy it again from the provider, without spaces.');

    let own = { provider, model, endpoint, apiKey };
    try {
      own = await testClientKey(clientUsage(deployment), own);
    } catch (err) {
      return res.status(422).json({ error: `The key was not saved. ${err.message}`, code: 'AI_KEY_REJECTED' });
    }
    await saveClientKey(deployment, own, { by });
    console.log(`[client-ai] ${by} set the ${provider} key of ${deployment.publicUrl}`);
    return send(res, deployment);
  },

  async removeKey(req, res, { deployment }) {
    await removeClientKey(deployment, requireOneOf(req.params.provider, 'AI provider', CLIENT_PROVIDERS));
    return send(res, deployment);
  },
};
