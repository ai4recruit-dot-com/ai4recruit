import { useState } from 'react';
import ConfirmDialog from '../common/ConfirmDialog.jsx';
import { errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { Alert, Button, Field, Input, PasswordInput } from '../ui/index.jsx';

/*
 * A client's own AI keys, one row for each provider. Used by the super admin
 * while setting a client up, and by the client's admin under AI usage.
 *
 * providers  from the API: { id, label, key: { last4, model, endpoint, ... } | null, defaultModel, needsEndpoint }
 * api        { save, remove }, each answering { providers }
 */

const KEY_PAGES = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  groq: 'https://console.groq.com/keys',
  azure: 'https://portal.azure.com',
};

const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

function KeyForm({ provider: p, api, onSaved, onCancel }) {
  const toast = useToast();
  const [form, setForm] = useState({ apiKey: '', model: p.key?.model || '', endpoint: p.key?.endpoint || '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!form.apiKey.trim() && !p.key) return setError('Enter the API key.');
    setSaving(true);
    try {
      const { providers } = await api.save({ ...form, provider: p.id, apiKey: form.apiKey.trim() });
      toast.success(`${p.label} key saved`);
      return onSaved(providers);
    } catch (err) {
      setError(errorMessage(err, 'The key could not be saved.'));
      return setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 max-w-lg space-y-4" noValidate autoComplete="off">
      {error && <Alert tone="error">{error}</Alert>}
      {p.needsEndpoint && (
        <Field label="Azure endpoint" required hint="From Azure, with or without /openai/v1 at the end">
          {(f) => <Input {...f} value={form.endpoint} onChange={set('endpoint')} placeholder="https://your-resource.openai.azure.com" spellCheck={false} />}
        </Field>
      )}
      <Field
        label="API key"
        required={!p.key}
        hint={p.key ? `Leave blank to keep the key ending ${p.key.last4}` : 'Kept encrypted. Nobody can read it back, only replace it.'}
      >
        {(f) => <PasswordInput {...f} value={form.apiKey} onChange={set('apiKey')} autoComplete="new-password" spellCheck={false} />}
      </Field>
      <a href={KEY_PAGES[p.id]} target="_blank" rel="noopener noreferrer" className="-mt-2 inline-block text-sm text-cobalt-700 hover:underline">
        Get a key from {p.label}
      </a>
      <Field
        label={p.needsEndpoint ? 'Deployment name' : 'Model'}
        required={p.needsEndpoint}
        hint={p.needsEndpoint ? 'From Deployments in Azure AI Foundry, e.g. gpt-4.1-mini' : `Leave blank for ${p.defaultModel}`}
      >
        {(f) => <Input {...f} value={form.model} onChange={set('model')} placeholder={p.defaultModel} maxLength={100} spellCheck={false} />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={saving}>{saving ? 'Testing the key…' : 'Test and save'}</Button>
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
      </div>
    </form>
  );
}

export default function ClientAiKeys({ providers, api, onChange }) {
  const toast = useToast();
  const [editing, setEditing] = useState('');
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      onChange((await api.remove(removing.id)).providers);
      toast.success(`${removing.label} key removed`);
    } catch (err) {
      toast.error(errorMessage(err, 'The key could not be removed.'));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <div className="card divide-y divide-ink-100 p-0">
      {providers.map(p => (
        <div key={p.id} className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium text-ink-800">{p.label}</p>
              <p className="mt-0.5 break-words text-xs text-ink-500">
                {p.key ? (
                  <>
                    Key ending <span className="font-mono">{p.key.last4}</span> · <span className="font-mono">{p.key.model}</span>
                    {' '}· added {day(p.key.addedAt)}{p.key.addedBy ? ` by ${p.key.addedBy}` : ''}
                  </>
                ) : 'No key'}
              </p>
            </div>
            {editing !== p.id && (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEditing(p.id)} aria-label={`${p.key ? 'Change' : 'Add'} ${p.label} key`}>
                  {p.key ? 'Change' : 'Add key'}
                </Button>
                {p.key && (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(p)} aria-label={`Remove ${p.label} key`}>Remove</Button>
                )}
              </div>
            )}
          </div>
          {editing === p.id && (
            <KeyForm
              provider={p}
              api={api}
              onSaved={(next) => { setEditing(''); onChange(next); }}
              onCancel={() => setEditing('')}
            />
          )}
        </div>
      ))}

      {removing && (
        <ConfirmDialog
          title={`Remove the ${removing.label} key?`}
          confirmLabel="Remove key"
          loading={busy}
          onConfirm={remove}
          onCancel={() => setRemoving(null)}
        >
          <p className="text-sm text-ink-600">AI on this site stops using this account. What it has used so far is kept.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
