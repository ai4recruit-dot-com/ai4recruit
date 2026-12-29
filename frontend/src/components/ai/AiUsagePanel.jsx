import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../api.js';
import { Alert, Badge, Button, Skeleton, SparkIcon } from '../ui/index.jsx';
import ClientAiKeys from './ClientAiKeys.jsx';

/**
 * AI providers: what each one has used, and how much of the loaded balance is
 * left. The super admin sees this about our keys, a client's admin about theirs.
 *
 * No provider tells an ordinary API key its remaining credit, so the balance
 * here is the amount the admin says they loaded, minus the metered cost of
 * every call since. It is an estimate; the provider's own dashboard is the
 * bill. "Out of credit" is not an estimate - it appears when a provider has
 * actually refused a call for lack of balance.
 */

const DASHBOARDS = {
  anthropic: 'https://console.anthropic.com/',
  gemini: 'https://aistudio.google.com/',
  azure: 'https://portal.azure.com/',
  openai: 'https://platform.openai.com/usage',
  copilot: 'https://github.com/settings/copilot',
  groq: 'https://console.groq.com/',
};

const usd = (n, digits = 2) => {
  const v = Number(n) || 0;
  if (v !== 0 && Math.abs(v) < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const num = (n) => (Number(n) || 0).toLocaleString('en-US');
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '-');

function BalanceBar({ balance }) {
  const left = 100 - balance.usedPct;
  const tone = balance.remainingUsd <= 0 ? 'bg-fail-500' : left < 20 ? 'bg-warn-500' : 'bg-pass-500';
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-ink-100">
      <div className={`h-full rounded-full ${tone} transition-all`} style={{ width: `${Math.max(0, Math.min(100, left))}%` }} />
    </div>
  );
}

function ProviderCard({ p, onChange, saving }) {
  const [editingBalance, setEditingBalance] = useState(false);
  const [balanceInput, setBalanceInput] = useState('');
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceIn, setPriceIn] = useState(p.price?.inputPerM ?? '');
  const [priceOut, setPriceOut] = useState(p.price?.outputPerM ?? '');

  const outOfCredit = p.status?.outOfCredit === true;
  const low = p.balance && p.balance.remainingUsd > 0 && 100 - p.balance.usedPct < 20;

  async function saveBalance(value) {
    const ok = await onChange({ provider: p.id, balanceUsd: value });
    if (ok) setEditingBalance(false);
  }

  async function savePrice(clear = false) {
    const ok = await onChange({
      provider: p.id,
      price: clear ? null : { inputPerM: Number(priceIn), outputPerM: Number(priceOut) },
    });
    if (ok) setEditingPrice(false);
  }

  return (
    <article className={`card flex flex-col gap-4 ${outOfCredit ? 'border-fail-200 ring-1 ring-fail-100' : ''}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-semibold text-ink-900">{p.label}</h3>
            {p.isDefault && <Badge tone="blue">Default</Badge>}
            {!p.enabled && <Badge tone="neutral">Hidden from recruiters</Badge>}
            {outOfCredit && <Badge tone="red">Out of credit</Badge>}
            {!outOfCredit && low && <Badge tone="yellow">Balance low</Badge>}
          </div>
          <p className="mt-0.5 font-mono text-xs text-ink-500">{p.model || 'no model set'}</p>
        </div>
        <a href={DASHBOARDS[p.id]} target="_blank" rel="noreferrer" className="text-xs font-medium text-cobalt-700 hover:underline">
          Provider dashboard ↗
        </a>
      </header>

      {/* Balance */}
      <section className="rounded-xl border border-ink-100 bg-ink-50/40 p-4">
        {p.balance && !editingBalance ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Estimated balance left</p>
                <p className={`font-display text-2xl font-semibold ${p.balance.remainingUsd <= 0 ? 'text-fail-600' : 'text-ink-900'}`}>
                  {usd(p.balance.remainingUsd)}
                  <span className="ml-1.5 text-sm font-normal text-ink-500">of {usd(p.balance.amountUsd)}</span>
                </p>
              </div>
              <button type="button" onClick={() => { setBalanceInput(String(p.balance.amountUsd)); setEditingBalance(true); }} className="text-xs font-medium text-cobalt-700 hover:underline">
                Top-up / change
              </button>
            </div>
            <div className="mt-2"><BalanceBar balance={p.balance} /></div>
            <p className="mt-2 text-xs text-ink-500">
              {usd(p.balance.spentUsd)} used since {when(p.balance.setAt)}
            </p>
          </>
        ) : editingBalance || !p.balance ? (
          <form
            onSubmit={(e) => { e.preventDefault(); saveBalance(balanceInput); }}
            className="flex flex-col gap-2"
          >
            <label className="text-xs font-medium text-ink-600" htmlFor={`bal-${p.id}`}>
              {p.balance ? 'New balance (USD) - counting restarts from now' : 'How much credit is on this account? (USD)'}
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id={`bal-${p.id}`}
                type="number"
                min="0"
                step="0.01"
                value={balanceInput}
                onChange={e => setBalanceInput(e.target.value)}
                placeholder="e.g. 50"
                className="input w-36"
              />
              <Button type="submit" size="sm" loading={saving} disabled={balanceInput === ''}>Save</Button>
              {p.balance && (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingBalance(false)}>Cancel</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => saveBalance(null)} className="text-fail-600">Stop tracking</Button>
                </>
              )}
            </div>
            {!p.balance && (
              <p className="text-xs text-ink-500">
                Enter what you loaded on the provider. Every question generated is priced and subtracted, so you see roughly what is left.
              </p>
            )}
          </form>
        ) : null}
      </section>

      {/* Usage */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['This month', usd(p.thisMonth.costUsd), `${num(p.thisMonth.calls)} calls`],
          ['Tokens this month', num(p.thisMonth.inputTokens + p.thisMonth.outputTokens), `${num(p.thisMonth.inputTokens)} in · ${num(p.thisMonth.outputTokens)} out`],
          ['All time', usd(p.totals.costUsd), `${num(p.totals.calls)} calls`],
          ['Failed calls', num(p.totals.failures), 'all time'],
        ].map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-ink-100 bg-white p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
            <p className="mt-0.5 font-display text-lg font-semibold text-ink-900">{value}</p>
            <p className="text-xs text-ink-500">{sub}</p>
          </div>
        ))}
      </section>

      {/* Price */}
      <section className="text-sm">
        {!editingPrice ? (
          <div className="flex flex-wrap items-center gap-2 text-ink-600">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-400">Price used</span>
            {p.price?.source === 'plan' ? (
              <span>Covered by the GitHub Copilot plan - each prompt uses its premium requests, not per-token billing</span>
            ) : p.price ? (
              <span>
                {usd(p.price.inputPerM)} in / {usd(p.price.outputPerM)} out per 1M tokens
                <span className="ml-1 text-xs text-ink-400">
                  ({p.price.source === 'admin' ? 'set by you' : 'list price'})
                </span>
              </span>
            ) : (
              <span className="text-warn-700">Unknown for this model - set it so spend can be estimated.</span>
            )}
            <button type="button" onClick={() => setEditingPrice(true)} className="text-xs font-medium text-cobalt-700 hover:underline">
              Edit
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); savePrice(); }} className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col text-xs text-ink-600">
              Input $/1M
              <input type="number" min="0" step="0.01" value={priceIn} onChange={e => setPriceIn(e.target.value)} className="input mt-1 w-28" />
            </label>
            <label className="flex flex-col text-xs text-ink-600">
              Output $/1M
              <input type="number" min="0" step="0.01" value={priceOut} onChange={e => setPriceOut(e.target.value)} className="input mt-1 w-28" />
            </label>
            <Button type="submit" size="sm" loading={saving} disabled={priceIn === '' || priceOut === ''}>Save</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditingPrice(false)}>Cancel</Button>
            {p.price?.source === 'admin' && (
              <Button type="button" size="sm" variant="ghost" onClick={() => savePrice(true)}>Use list price</Button>
            )}
          </form>
        )}
      </section>

      {/* Health */}
      <section className="grid gap-1 text-xs text-ink-500">
        <p>Last successful call: <span className="text-ink-700">{when(p.status?.lastOkAt)}</span></p>
       {p.status?.lastError &&
        Date.now() - new Date(p.status.lastErrorAt).getTime() < 24 * 60 * 60 * 1000 && (
          <p className="text-fail-600">
            Last error ({when(p.status.lastErrorAt)}): {p.status.lastError}
          </p>
        )}
      </section>

      <footer className="mt-auto flex flex-wrap gap-2 border-t border-ink-100 pt-3">
        {!p.isDefault && p.enabled && (
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => onChange({ defaultProvider: p.id })}>
            Make default
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={saving}
          onClick={() => onChange({ provider: p.id, enabled: !p.enabled })}
        >
          {p.enabled ? 'Hide from recruiters' : 'Offer to recruiters'}
        </Button>
      </footer>
    </article>
  );
}

/** Loads the page's data. `load` and `update` both answer { providers }. */
export function useAiUsage(load, update) {
  const [providers, setProviders] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    setError('');
    try {
      const data = await load();
      setProviders(data.providers || []);
    } catch (err) {
      setError(errorMessage(err, 'Could not load AI usage.'));
    }
  }, [load]);

  useEffect(() => { reload(); }, [reload]);

  async function change(patch) {
    setSaving(true);
    setError('');
    try {
      const data = await update(patch);
      setProviders(data.providers || []);
      return true;
    } catch (err) {
      setError(errorMessage(err, 'That change could not be saved.'));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return { providers, setProviders, error, saving, reload, change };
}

export function RefreshButton({ onClick }) {
  return <button type="button" onClick={onClick} className="text-sm text-cobalt-600 hover:underline">Refresh</button>;
}

/**
 * @param {object} props.usage  from useAiUsage()
 * @param {object} [props.keys] { save, remove }, for a client whose keys are kept in the panel
 *   rather than in the server's environment
 */
export default function AiUsagePanel({ usage, keys }) {
  const { providers, setProviders, error, saving, change } = usage;
  const configured = (providers || []).filter(p => p.configured);
  const missing = (providers || []).filter(p => !p.configured);
  const monthTotal = configured.reduce((s, p) => s + p.thisMonth.costUsd, 0);
  const outOfCredit = configured.filter(p => p.status?.outOfCredit);

  return (
    <>
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {outOfCredit.length > 0 && (
        <Alert tone="error" title="A provider has run out of credit" className="mb-4">
          {outOfCredit.map(p => p.label).join(', ')} refused a request for lack of balance. Recruiters picking it
          will see an error - top it up, or hide it and make another provider the default.
        </Alert>
      )}

      <Alert tone="info" className="mb-6">
        Providers do not report a remaining balance to an API key, so the balance here is what you enter minus the
        estimated cost of every call since. Token counts are exact; prices are list prices unless you set your own.
        The provider's dashboard is the real bill.
      </Alert>

      {!providers ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            <div className="card">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Spend this month (est.)</p>
              <p className="mt-1 font-display text-2xl font-semibold text-ink-900">{usd(monthTotal)}</p>
            </div>
            <div className="card">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Providers configured</p>
              <p className="mt-1 font-display text-2xl font-semibold text-ink-900">{configured.length}</p>
            </div>
            <div className="card">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Default for recruiters</p>
              <p className="mt-1 font-display text-lg font-semibold text-ink-900">
                {configured.find(p => p.isDefault)?.label || 'None'}
              </p>
            </div>
          </div>

          {configured.length === 0 ? (
            <div className="card text-center text-sm text-ink-600">
              <SparkIcon className="mx-auto mb-2 h-6 w-6 text-violet-500" />
              {keys
                ? 'No AI key has been added yet. AI on this site works without one. Once there is a key, what it uses is shown here.'
                : 'No AI provider has a key yet. Add one of the keys below to the server environment and restart it.'}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {configured.map(p => <ProviderCard key={p.id} p={p} onChange={change} saving={saving} />)}
            </div>
          )}

          {keys && (
            <section className="mt-8">
              <h2 className="mb-2 font-display text-sm font-semibold text-ink-700">AI keys</h2>
              <ClientAiKeys providers={providers} api={keys} onChange={setProviders} />
            </section>
          )}

          {!keys && missing.length > 0 && (
            <div className="mt-8">
              <h2 className="mb-2 font-display text-sm font-semibold text-ink-700">Not configured</h2>
              <div className="card divide-y divide-ink-100 p-0">
                {missing.map(p => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <span className="font-medium text-ink-800">{p.label}</span>
                    <span className="font-mono text-xs text-ink-500">
                      {{
                        anthropic: 'ANTHROPIC_API_KEY',
                        gemini: 'GEMINI_API_KEY',
                        azure: 'AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT',
                        openai: 'OPENAI_API_KEY',
                        copilot: 'GITHUB_COPILOT_TOKEN',
                        groq: 'GROQ_API_KEY',
                      }[p.id]}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
