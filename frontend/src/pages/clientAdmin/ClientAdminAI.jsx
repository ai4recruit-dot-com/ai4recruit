import { useState } from 'react';
import ClientAdminShell, { Stat, day, useLoad } from '../../components/clientAdmin/ClientAdminShell.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import { errorMessage } from '../../api.js';
import { clientAdminAPI } from '../../lib/clientAdmin.js';
import { useToast } from '../../lib/toast.jsx';
import { Alert, Button, Field, Input, PasswordInput, Select, Skeleton } from '../../components/ui/index.jsx';

/*
 * The client's own AI key, and what it has been used for. Writing questions,
 * reading resumes and marking answers on this site run on it once it is added.
 * Our own keys and what they cost never appear here.
 */

const KEY_PAGES = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  groq: 'https://console.groq.com/keys',
  azure: 'https://portal.azure.com',
};

const count = (n) => Number(n || 0).toLocaleString();
/** "-" when nothing could be priced, rather than a zero that reads as free. */
const cost = ({ costUsd: n, unpriced }) => {
  if (!n && unpriced) return '-';
  return n > 0 && n < 0.01 ? 'under $0.01' : `$${Number(n || 0).toFixed(2)}`;
};
const monthName = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

function KeyForm({ current, providers, onSaved, onCancel }) {
  const toast = useToast();
  const [form, setForm] = useState({
    provider: current?.provider || providers[0].id, apiKey: '', model: current?.model || '', endpoint: current?.endpoint || '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));
  const provider = providers.find(p => p.id === form.provider) || providers[0];
  const keepsKey = current?.provider === form.provider;

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!form.apiKey.trim() && !keepsKey) return setError('Enter the API key.');
    setSaving(true);
    try {
      const view = await clientAdminAPI.saveAiKey({ ...form, apiKey: form.apiKey.trim() });
      toast.success('AI key saved');
      return onSaved(view);
    } catch (err) {
      setError(errorMessage(err, 'The key could not be saved.'));
      return setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 max-w-lg space-y-4" noValidate autoComplete="off">
      {error && <Alert tone="error">{error}</Alert>}
      <Field label="AI provider" required>
        {(p) => (
          <Select {...p} value={form.provider} onChange={e => setForm(f => ({ ...f, provider: e.target.value, model: '' }))}>
            {providers.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        )}
      </Field>
      {provider.needsEndpoint && (
        <Field label="Azure endpoint" required hint="On your Azure OpenAI resource, under Keys and Endpoint">
          {(p) => <Input {...p} value={form.endpoint} onChange={set('endpoint')} placeholder="https://your-resource.openai.azure.com" spellCheck={false} />}
        </Field>
      )}
      <Field
        label="API key"
        required={!keepsKey}
        hint={keepsKey ? `Leave blank to keep the key ending ${current.last4}` : 'Kept encrypted. Nobody can read it back, only replace it.'}
      >
        {(p) => <PasswordInput {...p} value={form.apiKey} onChange={set('apiKey')} autoComplete="new-password" spellCheck={false} />}
      </Field>
      <a href={KEY_PAGES[provider.id]} target="_blank" rel="noopener noreferrer" className="-mt-2 inline-block text-sm text-cobalt-700 hover:underline">
        Get a key from {provider.label}
      </a>
      <Field
        label={provider.needsEndpoint ? 'Deployment name' : 'Model'}
        required={provider.needsEndpoint}
        hint={provider.needsEndpoint ? 'The name you gave the model in Azure' : `Leave blank for ${provider.defaultModel}`}
      >
        {(p) => <Input {...p} value={form.model} onChange={set('model')} placeholder={provider.defaultModel} maxLength={100} spellCheck={false} />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" loading={saving}>{saving ? 'Testing the key…' : 'Test and save'}</Button>
        {onCancel && <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>}
      </div>
    </form>
  );
}

function KeyCard({ view, onChanged }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const { key, providers } = view;
  const saved = (next) => { setEditing(false); onChanged(next); };

  async function remove() {
    setBusy(true);
    try {
      onChanged(await clientAdminAPI.removeAiKey());
      toast.success('AI key removed');
    } catch (err) {
      toast.error(errorMessage(err, 'The key could not be removed.'));
    } finally {
      setBusy(false);
      setRemoving(false);
    }
  }

  return (
    <section className="card">
      {key && !editing ? (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-ink-900">{providers.find(p => p.id === key.provider)?.label || key.provider}</h2>
            <p className="mt-1 text-sm text-ink-600">
              Key ending <span className="font-mono">{key.last4}</span> · model <span className="font-mono">{key.model}</span>
            </p>
            <p className="mt-1 text-xs text-ink-400">Added {day(key.addedAt)}{key.addedBy ? ` by ${key.addedBy}` : ''}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Change</Button>
            <Button size="sm" variant="secondary" onClick={() => setRemoving(true)}>Remove</Button>
          </div>
        </div>
      ) : (
        <>
          <h2 className="text-base font-semibold text-ink-900">{key ? 'Change your AI key' : 'Add your AI key'}</h2>
          {!key && (
            <p className="mt-1 max-w-2xl text-sm text-ink-600">
              Writing questions, reading resumes and marking answers on this site then run on your own account with the AI
              provider, and what it uses is shown here. Until you add a key, AI on this site keeps working without one, and
              no usage is shown.
            </p>
          )}
          <KeyForm key={key?.addedAt || 'new'} current={key} providers={providers} onSaved={saved} onCancel={key ? () => setEditing(false) : null} />
        </>
      )}

      {removing && (
        <ConfirmDialog
          title="Remove your AI key?"
          confirmLabel="Remove key"
          loading={busy}
          onConfirm={remove}
          onCancel={() => setRemoving(false)}
        >
          <p className="text-sm text-ink-600">
            AI on this site stops using your account. The usage recorded so far stays here.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function Usage({ usage }) {
  const { thisMonth: m, total, months } = usage;
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="AI requests this month" value={m.calls} sub={`${count(total.calls)} in all`} />
        <Stat label="Tokens in" value={m.input} sub={`${count(total.input)} in all`} />
        <Stat label="Tokens out" value={m.output} sub={`${count(total.output)} in all`} />
        <Stat label="Estimated cost" value={cost(m)} sub={`${cost(total)} in all, US dollars`} />
      </div>
      <div className="card-flush overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-ink-100 bg-ink-50/60">
            <tr>
              {['Month', 'Requests', 'Failed', 'Tokens in', 'Tokens out', 'Estimated cost'].map((h, i) => (
                <th key={h} className={`table-head px-5 py-3 ${i ? 'text-right' : 'text-left'}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {months.map(r => (
              <tr key={r.month}>
                <td className="px-5 py-3.5 font-medium text-ink-900">{monthName(r.month)}</td>
                {[count(r.calls), count(r.failures), count(r.input), count(r.output), cost(r)].map((v, i) => (
                  <td key={i} className="px-5 py-3.5 text-right tabular-nums">{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-500">
        The cost is worked out from the provider&apos;s list prices; the exact amount is on your bill from them.
        {total.unpriced > 0 && ` ${count(total.unpriced)} requests used a model we have no price for and are not in the estimate.`}
      </p>
    </>
  );
}

export default function ClientAdminAI() {
  const { data, error, loading } = useLoad(clientAdminAPI.ai);
  const [changed, setChanged] = useState(null);
  const view = changed || data;
  const used = view && (view.usage.total.calls > 0 || view.usage.total.failures > 0);
  const failing = view?.key && view.usage.lastErrorAt > (view.usage.lastOkAt || '');

  return (
    <ClientAdminShell title="AI usage" description="Your own AI key, and what it has used">
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && !view && <Skeleton className="h-56 w-full" />}
      {view && (
        <div className="space-y-6">
          {failing && (
            <Alert tone="error" title={`The last AI request failed on ${day(view.usage.lastErrorAt)}`}>{view.usage.lastError}</Alert>
          )}
          <KeyCard view={view} onChanged={setChanged} />
          {(view.key || used) && <Usage usage={view.usage} />}
        </div>
      )}
    </ClientAdminShell>
  );
}
