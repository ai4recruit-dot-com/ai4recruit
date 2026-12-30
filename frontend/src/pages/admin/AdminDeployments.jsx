import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import ClientAiKeys from '../../components/ai/ClientAiKeys.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import { adminAPI, errorMessage } from '../../api.js';
import { deploymentsAPI } from '../../lib/deploymentsApi.js';
import { codeStanding } from '../../lib/codeVersions.js';
import { allSnippets, previewAddress } from '../../lib/deploymentSnippets.js';
import { useToast } from '../../lib/toast.jsx';
import {
  Alert, Badge, Button, EmptyState, Field, Input, Modal, Select, Skeleton, Spinner, Tabs, Textarea,
  AlertIcon, ArrowLeftIcon, CheckIcon, CopyIcon, EyeIcon, PlusIcon, TrashIcon, WindowIcon, XIcon,
} from '../../components/ui/index.jsx';

/*
 * Client domains: AI4RECRUIT on a client's own site under a path, e.g.
 * https://www.example.com/ta, set up here once instead of a rebuild
 * per client.
 *
 * The operator adds the address and the customer account, sends the
 * generated proxy rule to the client's web team, checks the connection, and
 * sets it live. While live, the client's site loads its branding and SEO from
 * here, and invitations from that account link to the client's address.
 */

const STATUS = {
  draft: { label: 'Draft', tone: 'neutral', hint: 'Not served yet. Visitors to the address see "not configured".' },
  live: { label: 'Live', tone: 'green', hint: 'Served on the client\'s address. Invitations sent from there link there.' },
  paused: { label: 'Paused', tone: 'yellow', hint: 'Switched off. The address shows "not configured" until it is live again.' },
};

const SNIPPET_TABS = [
  { value: 'nginx', label: 'Nginx' },
  { value: 'cloudflare', label: 'Cloudflare Worker' },
  { value: 'vercel', label: 'Vercel' },
  { value: 'akamai', label: 'Akamai' },
  { value: 'cloudfront', label: 'AWS CloudFront' },
  { value: 'azure', label: 'Azure Front Door' },
  { value: 'netlify', label: 'Netlify' },
  { value: 'render', label: 'Render' },
  { value: 'node', label: 'Node / Express' },
  { value: 'apache', label: 'Apache' },
  { value: 'iis', label: 'Windows IIS' },
  { value: 'subdomain', label: 'Own subdomain' },
  { value: 'any', label: 'Any other' },
  { value: 'notes', label: 'Notes for their team' },
];

const when = (iso) => (iso
  ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '-');

/** "/campus-recruit" -> "Campus Recruit" and "/ta" -> "Talent Acquisition", as the backend names the section. */
function sectionName(basePath) {
  const last = String(basePath || '').split('/').filter(Boolean).pop();
  if (!last) return 'Careers';
  if (last.toLowerCase() === 'ta') return 'Talent Acquisition';
  return last.split(/[-_.]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function StatusBadge({ status }) {
  const s = STATUS[status] || STATUS.draft;
  return (
    <Badge tone={s.tone}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${status === 'live' ? 'bg-pass-500' : status === 'paused' ? 'bg-warn-500' : 'bg-ink-300'}`}
        aria-hidden="true"
      />
      {s.label}
    </Badge>
  );
}

function CheckSummary({ check }) {
  if (!check) return <span className="text-xs text-ink-400">Never checked</span>;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs ${check.ok ? 'text-pass-700' : 'text-fail-700'}`}>
      {check.ok ? <CheckIcon className="h-3.5 w-3.5" /> : <AlertIcon className="h-3.5 w-3.5" />}
      {check.ok ? 'Passed' : 'Failed'}
      <span className="text-ink-400">· {when(check.at)}</span>
    </span>
  );
}

/* ── Clipboard ─────────────────────────────────────────────────────────── */

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers and non-secure contexts: a hidden textarea and execCommand.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

function CopyButton({ text, label = 'Copy', copiedLabel = 'Copied', className = '' }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`btn-secondary btn-sm ${className}`}
      onClick={async () => {
        const ok = await copyText(text);
        if (ok) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } else {
          toast.error('Could not copy. Select the text and copy it by hand.');
        }
      }}
    >
      {copied ? <CheckIcon className="h-3.5 w-3.5" /> : <CopyIcon className="h-3.5 w-3.5" />}
      {copied ? copiedLabel : label}
    </button>
  );
}

function CopyLine({ value }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-ink-100 bg-paper py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink-700" title={value}>{value}</code>
      <CopyButton text={value} />
    </div>
  );
}

/* ── Customer picker ───────────────────────────────────────────────────── */

function AccountPicker({ value, onChange, error, id, describedBy }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setLoadError('');
      adminAPI.customers({ q: q.trim() || undefined, pageSize: 50 })
        .then(res => { if (!cancelled) setOptions(res?.data || []); })
        .catch(err => { if (!cancelled) { setOptions([]); setLoadError(errorMessage(err, 'Customers could not be loaded.')); } })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [q]);

  const known = options.some(o => o.email === value);
  const label = (o) => [o.company || o.companyName, o.name, o.email].filter(Boolean).join(' · ');

  return (
    <div className="space-y-2">
      <div className="relative">
        <Input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search customers by name, company or email"
          aria-label="Search customers"
        />
        {loading && <Spinner size="xs" tone="ink" className="absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      <Select
        id={id}
        aria-describedby={describedBy}
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        error={error}
      >
        <option value="">{options.length ? 'Choose the customer account' : (loading ? 'Loading customers…' : 'No customers match')}</option>
        {value && !known && <option value={value}>{value}</option>}
        {options.map(o => (
          <option key={o.email} value={o.email}>{label(o)}</option>
        ))}
      </Select>
      {loadError && <p className="field-error">{loadError}</p>}
    </div>
  );
}

/* ── The add / edit form ───────────────────────────────────────────────── */

function emptyValues(d) {
  return {
    publicUrl: d?.publicUrl || '',
    clientName: d?.clientName || '',
    ownerEmail: d?.ownerEmail || '',
    brandName: d?.brand?.name || '',
    logoUrl: d?.brand?.logoUrl || '',
    faviconUrl: d?.brand?.faviconUrl || '',
    primaryColor: d?.brand?.primaryColor || '',
    seoTitle: d?.seo?.title || '',
    seoDescription: d?.seo?.description || '',
    headline: d?.landing?.headline || '',
    intro: d?.landing?.intro || '',
    notes: d?.notes || '',
  };
}

function toPayload(v) {
  return {
    publicUrl: v.publicUrl.trim(),
    clientName: v.clientName.trim(),
    ownerEmail: v.ownerEmail,
    brand: { name: v.brandName.trim() || null, logoUrl: v.logoUrl.trim() || null, faviconUrl: v.faviconUrl.trim() || null, primaryColor: v.primaryColor.trim() || null },
    seo: { title: v.seoTitle.trim() || null, description: v.seoDescription.trim() || null },
    landing: { headline: v.headline.trim() || null, intro: v.intro.trim() || null },
    notes: v.notes.trim() || null,
  };
}

function FormSection({ title, description, children }) {
  return (
    <section className="grid gap-4 border-t border-ink-100 pt-5 first:border-t-0 first:pt-0 md:grid-cols-[200px_1fr] md:gap-6">
      <div>
        <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
        {description && <p className="mt-1 text-xs text-ink-500 text-pretty">{description}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** How the result reads in Google: "example.com › ta", the title, the description. */
function SearchPreview({ values }) {
  const where = previewAddress(values.publicUrl);
  if (!where || where.error) return null;
  let host = '';
  try { host = new URL(where.origin).hostname.replace(/^www\./, ''); } catch { /* none */ }
  const crumbs = where.basePath.split('/').filter(Boolean);
  const name = values.brandName.trim() || values.clientName.trim() || 'Client';
  const title = values.seoTitle.trim() || `${sectionName(where.basePath)} | ${name}`;
  const description = values.seoDescription.trim()
    || `${sectionName(where.basePath)} at ${name}: how the hiring process works, how to prepare for your online assessment, and where to sign in.`;
  return (
    <div className="rounded-lg border border-ink-100 bg-white p-4">
      <p className="eyebrow mb-2">In Google</p>
      <p className="truncate text-xs text-ink-600">
        <span className="text-ink-900">{host}</span>
        {crumbs.map(c => <span key={c}> › {c}</span>)}
      </p>
      <p className="mt-0.5 truncate text-lg leading-snug text-[#1a0dab]">{title}</p>
      <p className="mt-1 line-clamp-2 text-sm text-ink-600">{description}</p>
    </div>
  );
}

function DeploymentForm({ formId, initial, onSubmit, serverError }) {
  const [values, setValues] = useState(() => emptyValues(initial));
  const [errors, setErrors] = useState({});
  const set = (key) => (e) => setValues(v => ({ ...v, [key]: e?.target ? e.target.value : e }));

  useEffect(() => { setValues(emptyValues(initial)); setErrors({}); }, [initial]);

  const where = previewAddress(values.publicUrl);
  const colorValid = /^#[0-9a-f]{6}$/i.test(values.primaryColor.trim());
  const logoValid = /^https:\/\//i.test(values.logoUrl.trim());
  const faviconValid = /^https:\/\//i.test(values.faviconUrl.trim());

  function submit(e) {
    e.preventDefault();
    const next = {};
    if (!values.publicUrl.trim()) next.publicUrl = 'Enter the address, e.g. https://www.example.com/ta';
    else if (where?.error) next.publicUrl = where.error;
    if (values.clientName.trim().length < 2) next.clientName = 'Enter the client\'s name.';
    if (!values.ownerEmail && initial?.ownerEmail) next.ownerEmail = 'Pick the customer account.';
    if (values.primaryColor.trim() && !/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(values.primaryColor.trim())) next.primaryColor = 'A hex colour such as #1F3AE0.';
    if (values.logoUrl.trim() && !logoValid) next.logoUrl = 'Use an https:// image address.';
    if (values.faviconUrl.trim() && !faviconValid) next.faviconUrl = 'Use an https:// image address.';
    setErrors(next);
    if (Object.keys(next).length) return;
    onSubmit(toPayload(values));
  }

  return (
    <form id={formId} onSubmit={submit} className="space-y-6" noValidate>
      {serverError && <Alert tone="error" title="Not saved">{serverError}</Alert>}

      <FormSection title="Address" description="Where the client publishes it. https only; a bare subdomain such as https://careers.example.com works too.">
        <Field label="Public URL" required error={errors.publicUrl}
          hint={where && !where.error ? `Site ${where.origin} · path ${where.basePath}` : 'e.g. https://www.example.com/ta'}>
          {(p) => <Input {...p} value={values.publicUrl} onChange={set('publicUrl')} placeholder="https://www.example.com/ta" autoComplete="off" spellCheck={false} />}
        </Field>
        <Field label="Client name" required error={errors.clientName}>
          {(p) => <Input {...p} value={values.clientName} onChange={set('clientName')} placeholder="Example Ltd" maxLength={80} />}
        </Field>
      </FormSection>

      <FormSection title="Customer account" description="New client? Leave this empty and create the logins on the next screen.">
        <Field label="Existing account" required={!!initial?.ownerEmail} error={errors.ownerEmail}>
          {(p) => <AccountPicker id={p.id} describedBy={p['aria-describedby']} value={values.ownerEmail} onChange={set('ownerEmail')} error={errors.ownerEmail} />}
        </Field>
      </FormSection>

      <FormSection title="Branding" description="Shown instead of ours everywhere on the client's address. Leave blank to use the client name in type.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Brand name" hint="Defaults to the client name.">
            {(p) => <Input {...p} value={values.brandName} onChange={set('brandName')} placeholder={values.clientName || 'Example Ltd'} maxLength={80} />}
          </Field>
          <Field label="Primary colour" error={errors.primaryColor} hint="Buttons and accents on the careers page.">
            {(p) => (
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Pick a colour"
                  value={colorValid ? values.primaryColor.trim() : '#1f3ae0'}
                  onChange={set('primaryColor')}
                  className="h-10 w-12 flex-shrink-0 cursor-pointer rounded-lg border border-ink-200 bg-white p-1"
                />
                <Input {...p} value={values.primaryColor} onChange={set('primaryColor')} placeholder="#0076CE" maxLength={7} className="font-mono" />
              </div>
            )}
          </Field>
        </div>
        <Field label="Logo URL" error={errors.logoUrl} hint="An https image, ideally a transparent PNG or SVG about 4:1.">
          {(p) => (
            <div className="flex items-center gap-3">
              <Input {...p} value={values.logoUrl} onChange={set('logoUrl')} placeholder="https://www.example.com/logo.svg" spellCheck={false} />
              {logoValid && (
                <span className="grid h-10 w-28 flex-shrink-0 place-items-center rounded-lg border border-ink-100 bg-white px-2">
                  <img src={values.logoUrl.trim()} alt="" className="max-h-7 w-auto object-contain" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} onLoad={e => { e.currentTarget.style.visibility = 'visible'; }} />
                </span>
              )}
            </div>
          )}
        </Field>
        <Field label="Tab icon URL (favicon)" error={errors.faviconUrl} hint="A square https image, PNG, SVG or ICO, shown in the browser tab. Blank uses the logo, then the first letter of the name.">
          {(p) => (
            <div className="flex items-center gap-3">
              <Input {...p} value={values.faviconUrl} onChange={set('faviconUrl')} placeholder="https://www.example.com/favicon.png" spellCheck={false} />
              {faviconValid && (
                <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-lg border border-ink-100 bg-white">
                  <img src={values.faviconUrl.trim()} alt="" className="h-6 w-6 object-contain" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} onLoad={e => { e.currentTarget.style.visibility = 'visible'; }} />
                </span>
              )}
            </div>
          )}
        </Field>
      </FormSection>

      <FormSection title="Search and landing page" description="What Google shows and what the careers page says. Blank fields get sensible defaults.">
        <Field label="SEO title" hint={`${values.seoTitle.length}/120 · e.g. Talent Acquisition | Example Ltd`}>
          {(p) => <Input {...p} value={values.seoTitle} onChange={set('seoTitle')} maxLength={120} placeholder={where && !where.error ? `${sectionName(where.basePath)} | ${values.brandName || values.clientName || 'Example Ltd'}` : 'Talent Acquisition | Example Ltd'} />}
        </Field>
        <Field label="SEO description" hint={`${values.seoDescription.length}/300 · written for candidates: campus recruitment, graduate hiring, the role names`}>
          {(p) => <Textarea {...p} rows={2} value={values.seoDescription} onChange={set('seoDescription')} maxLength={300} />}
        </Field>
        <Field label="Landing headline">
          {(p) => <Input {...p} value={values.headline} onChange={set('headline')} maxLength={140} placeholder={`Start your career at ${values.brandName || values.clientName || 'Example Ltd'}`} />}
        </Field>
        <Field label="Landing intro" hint={`${values.intro.length}/1200`}>
          {(p) => <Textarea {...p} rows={3} value={values.intro} onChange={set('intro')} maxLength={1200} />}
        </Field>
        <SearchPreview values={values} />
      </FormSection>

      <FormSection title="Internal notes" description="Only operators see these. Contract dates, the client's web contact, anything useful.">
        <Field label="Notes">
          {(p) => <Textarea {...p} rows={2} value={values.notes} onChange={set('notes')} maxLength={2000} />}
        </Field>
      </FormSection>
    </form>
  );
}

/* ── Connection check ──────────────────────────────────────────────────── */

function CheckSteps({ check }) {
  if (!check) {
    return (
      <p className="rounded-lg border border-dashed border-ink-200 px-4 py-6 text-center text-sm text-ink-500">
        Not checked yet. Run it once the client says the proxy rule is in place.
      </p>
    );
  }
  return (
    <div>
      <div className={`mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${check.ok ? 'bg-pass-50 text-pass-700' : 'bg-fail-50 text-fail-700'}`}>
        {check.ok ? <CheckIcon /> : <AlertIcon />}
        <span className="font-medium">{check.ok ? 'Everything required works.' : 'Something required is not working yet.'}</span>
        <span className="ml-auto text-xs opacity-80">{when(check.at)}</span>
      </div>
      <ul className="divide-y divide-ink-100">
        {(check.details || []).map(step => (
          <li key={step.step} className="flex gap-3 py-3">
            <span
              className={`mt-0.5 grid h-5 w-5 flex-shrink-0 place-items-center rounded-full ${
                step.ok ? 'bg-pass-50 text-pass-600' : step.optional ? 'bg-warn-50 text-warn-600' : 'bg-fail-50 text-fail-600'
              }`}
              aria-label={step.ok ? 'Passed' : step.optional ? 'Advice' : 'Failed'}
            >
              {step.ok ? <CheckIcon className="h-3 w-3" /> : step.optional ? <AlertIcon className="h-3 w-3" /> : <XIcon className="h-3 w-3" />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink-900">
                {step.step}
                {step.optional && <span className="ml-2 font-mono text-2xs font-normal uppercase tracking-eyebrow text-ink-400">advice</span>}
              </p>
              <p className="mt-0.5 break-words text-sm text-ink-500">{step.detail}</p>
              {!step.ok && step.fix?.length > 0 && (
                <div className="mt-2 rounded-lg border border-ink-100 bg-paper px-4 py-3">
                  <p className="text-xs font-semibold text-ink-700">How to fix it</p>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-sm text-ink-600">
                    {step.fix.map(f => <li key={f} className="break-words">{f}</li>)}
                  </ol>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── The client's logins ───────────────────────────────────────────────── */

/** 14 characters without look-alikes (0/O, 1/l/I), so it can be read out on a call. */
function generatePassword() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  // Values past the last full multiple of the alphabet are skipped to keep every character equally likely.
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < 14) {
    for (const n of crypto.getRandomValues(new Uint8Array(32))) {
      if (n < limit && out.length < 14) out += chars[n % chars.length];
    }
  }
  return out;
}

const PANELS = {
  admin: { title: 'Admin panel', who: 'admin', path: '/admin/login', hint: 'Sees every candidate and assessment, the licence, support, AI usage and privacy requests.' },
  recruiter: { title: 'Recruiter panel', who: 'recruiter', path: '/login', hint: 'Creates assessments, jobs, interviews and offers.' },
};

/** New login for a role, or a new password for an existing one (`login`). */
function LoginForm({ d, role, login, onDone, onCancel }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: '', email: login?.email || '', password: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));
  const { who } = PANELS[role];

  async function submit(e) {
    e.preventDefault();
    const next = {};
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = `Enter the ${who}'s email.`;
    if (form.password.length < 8) next.password = 'At least 8 characters.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setError('');
    const email = form.email.trim().toLowerCase();
    try {
      const res = login
        ? await deploymentsAPI.setLoginPassword(d.id, login.id, form.password)
        : await deploymentsAPI.addLogin(d.id, { role, email, password: form.password, ...(form.name.trim() ? { name: form.name.trim() } : {}) });
      toast.success(login ? 'New password set.' : `The ${who} login was created.`);
      onDone(res, { role, email, password: form.password });
    } catch (err) {
      const message = errorMessage(err, 'The login could not be saved.');
      setError(message);
      toast.error(message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-4 rounded-lg border border-ink-100 bg-paper p-4" noValidate autoComplete="off">
      {error && <Alert tone="error" title="Not saved">{error}</Alert>}
      {login ? (
        <p className="text-sm text-ink-600">
          New password for <span className="break-all font-medium text-ink-900">{login.email}</span>. The old one stops working at once.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" required error={errors.email}>
            {(p) => <Input {...p} type="email" value={form.email} onChange={set('email')} placeholder={`${who}@example.com`} autoComplete="off" spellCheck={false} />}
          </Field>
          <Field label="Name">
            {(p) => <Input {...p} value={form.name} onChange={set('name')} placeholder={d.clientName} maxLength={80} autoComplete="off" />}
          </Field>
        </div>
      )}
      <Field label="Password" required error={errors.password} hint="At least 8 characters.">
        {(p) => (
          <div className="flex items-center gap-2">
            <Input {...p} value={form.password} onChange={set('password')} maxLength={200} autoComplete="off" spellCheck={false} className="font-mono" />
            <Button type="button" variant="secondary" className="flex-shrink-0" onClick={() => setForm(f => ({ ...f, password: generatePassword() }))}>Generate</Button>
          </div>
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={saving}>{login ? 'Set new password' : `Create ${who} login`}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function RoleLogins({ d, role, logins, onChange }) {
  const toast = useToast();
  const panel = PANELS[role];
  const [form, setForm] = useState(null); // 'new' or a login
  const [saved, setSaved] = useState(null); // shown once, then gone with the page
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const mine = logins.filter(l => l.role === role);
  const start = (what) => { setSaved(null); setRemoving(null); setForm(what); };

  async function remove(login) {
    setBusy(true);
    try {
      onChange(await deploymentsAPI.removeLogin(d.id, login.id));
      toast.success(`${login.email} can no longer sign in.`);
      setRemoving(null);
    } catch (err) {
      toast.error(errorMessage(err, 'The login could not be removed.'));
    } finally {
      setBusy(false);
    }
  }

  const details = saved && [
    `${panel.title}: ${d.publicUrl}${panel.path}`,
    `Email: ${saved.email}`,
    `Password: ${saved.password}`,
  ].join('\n');

  return (
    <section className="border-t border-ink-100 pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-ink-900">{panel.title}</h4>
          <p className="mt-0.5 text-xs text-ink-500">{panel.hint}</p>
        </div>
        {form !== 'new' && (
          <Button size="sm" variant={mine.length ? 'secondary' : 'primary'} onClick={() => start('new')}>
            <PlusIcon className="h-3.5 w-3.5" /> {mine.length ? `Add ${panel.who}` : `Create ${panel.who} login`}
          </Button>
        )}
      </div>

      {mine.length === 0 && form !== 'new' && (
        <p className="mt-3 text-sm text-ink-500">
          {d.ownerEmail && !d.owner?.missing
            ? <>No login yet. Until you create one, the customer account <span className="break-all font-medium text-ink-800">{d.ownerEmail}</span> opens this panel.</>
            : 'No login yet, so nobody can open this panel.'}
        </p>
      )}

      {mine.length > 0 && (
        <ul className="mt-3 divide-y divide-ink-100 rounded-lg border border-ink-100">
          {mine.map(l => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-all text-sm font-medium text-ink-900">{l.email}</p>
                <p className="text-xs text-ink-500">{l.name} · {l.lastLoginAt ? `last signed in ${when(l.lastLoginAt)}` : 'never signed in'}</p>
              </div>
              {removing === l.id ? (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="danger" loading={busy} onClick={() => remove(l)}>Yes, remove</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>Keep</Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => start(l)}>New password</Button>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${l.email}`} onClick={() => { setForm(null); setRemoving(l.id); }}><TrashIcon className="h-3.5 w-3.5" /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {form && (
        <LoginForm
          key={form === 'new' ? 'new' : form.id}
          d={d}
          role={role}
          login={form === 'new' ? null : form}
          onCancel={() => setForm(null)}
          onDone={(res, credentials) => { setForm(null); setSaved(credentials); onChange(res); }}
        />
      )}

      {saved && (
        <div className="mt-3 rounded-lg border border-pass-100 bg-pass-50 p-4">
          <p className="text-sm font-medium text-pass-700">Send these to {d.clientName}. The password is not shown again.</p>
          <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-ink-800">{details}</pre>
          <CopyButton text={details} label="Copy login details" className="mt-3" />
        </div>
      )}
    </section>
  );
}

function LoginsCard({ d, logins, clientDatabase, onChange }) {
  return (
    <div className="card">
      <h3 className="text-base font-semibold text-ink-900">Logins for {d.clientName}</h3>
      <p className="mt-1 text-sm text-ink-500">
        Kept in the client database. They work only on {d.publicUrl}, not on our own site.
      </p>
      <div className="mt-5 space-y-5">
        {!clientDatabase && <p className="text-sm text-ink-500">Connect the client database first. See step 1 of the checklist.</p>}
        {clientDatabase && logins === undefined && <Skeleton className="h-24 w-full" />}
        {clientDatabase && logins === false && <p className="text-sm text-fail-700">The logins could not be loaded. Reload the page to try again.</p>}
        {clientDatabase && logins && Object.keys(PANELS).map(role => (
          <RoleLogins key={role} d={d} role={role} logins={logins} onChange={onChange} />
        ))}
      </div>
    </div>
  );
}

/** Their AI keys. Entered while setting them up, so their panel has them from the first day. */
function AiKeysCard({ d, providers, onChange }) {
  const api = useMemo(() => deploymentsAPI.ai(d.id), [d.id]);
  return (
    <div className="card">
      <h3 className="text-base font-semibold text-ink-900">AI keys for {d.clientName}</h3>
      <p className="mt-1 text-sm text-ink-500">
        AI on their site then runs on these accounts, and their admin sees what each has used under AI usage. Until there is a
        key it runs on ours, and their AI usage page stays empty.
      </p>
      <div className="mt-4">
        {providers === undefined && <Skeleton className="h-40 w-full" />}
        {providers === false && <p className="text-sm text-fail-700">The AI keys could not be loaded. Reload the page to try again.</p>}
        {providers && <ClientAiKeys providers={providers} api={api} onChange={onChange} />}
      </div>
    </div>
  );
}

/** What the account made on our own site before it had this address, brought over to it. */
function CopiedData({ d, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const last = d.dataCopy?.email === d.ownerEmail ? d.dataCopy : null;

  async function copy() {
    setBusy(true);
    try {
      const res = await deploymentsAPI.copyData(d.id);
      onDone(res);
      const { added, updated } = res.deployment.dataCopy;
      toast.success(added || updated ? 'Their data was copied.' : 'Nothing new to copy.');
    } catch (err) {
      toast.error(errorMessage(err, 'The data could not be copied.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 flex flex-wrap items-start justify-between gap-3 border-t border-ink-100 pt-4">
      <div className="min-w-0 flex-1 text-sm text-ink-500">
        <p className="font-medium text-ink-800">Their data from our own site</p>
        <p className="mt-1 text-pretty">
          {last
            ? `Copied ${when(last.at)}: ${last.assessments} assessments, ${last.jobs} jobs, ${last.interviews} interviews, ${last.offers} offers.`
            : 'Not copied yet.'}
          {' '}While this is live it is copied once a day. What they change or delete here stays as they left it.
        </p>
      </div>
      <Button size="sm" variant="secondary" loading={busy} onClick={copy}>Copy now</Button>
    </div>
  );
}

/* ── Detail ────────────────────────────────────────────────────────────── */

const CODE_STATE = {
  none: { label: 'Not given yet', tone: 'neutral' },
  current: { label: 'Has the newest version', tone: 'green' },
  older: { label: 'New version available', tone: 'blue' },
  changed: { label: 'Changed by them', tone: 'yellow' },
};

/** The client's own copy of the site, for a company that asks to run it itself. */
function CodeCard({ d, code, signing, licensed, licence, customerHref, onDownloaded, onUpdated }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(false);
  const ready = signing && licensed;
  const { state, have, news } = codeStanding(code, d);
  const badge = CODE_STATE[state];

  async function setChanged(codeChanged) {
    setBusy('changed');
    try {
      onUpdated(await deploymentsAPI.update(d.id, { codeChanged }));
      toast.success(codeChanged ? `${d.clientName} gets no newer code from now on.` : `${d.clientName} can get new versions again.`);
      setConfirming(false);
    } catch (err) {
      toast.error(errorMessage(err, 'The change could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  async function download(kind, call) {
    setBusy(kind);
    try {
      toast.success(`${await call(d.id)} downloaded.`);
      onDownloaded();
    } catch (err) {
      toast.error(errorMessage(err, 'The download did not work. Try again.'));
    } finally {
      setBusy('');
    }
  }

  const last = (entry) => (entry ? `${when(entry.at)} by ${entry.by}` : 'Never');
  return (
    <div className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="text-base font-semibold text-ink-900">Code for {d.clientName}</h3>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      <p className="mt-1 text-sm text-ink-500 text-pretty">
        Their own copy of the site as a ZIP, with their brand, a step-by-step README, a licence key and its token. They run it on
        their own server, with an empty database.
      </p>

      {!licensed && (
        <Alert tone="warn" title="Set the licence dates first" className="mt-4">
          The ZIP carries a licence key with those dates.{' '}
          {d.owner?.email && !d.owner.missing
            ? <Link to={customerHref} className="font-medium underline">Set the licence</Link>
            : 'Create a login on this page, then set the dates on the customer page.'}
        </Alert>
      )}
      {licensed && !signing && (
        <Alert tone="warn" title="LICENCE_SIGNING_KEY is missing" className="mt-4">
          On Render, open the API service, then Environment. Add LICENCE_SIGNING_KEY with the value from backend/.env, and save.
        </Alert>
      )}

      {code?.behind && (
        <Alert tone="warn" title="The ZIP is behind the app" className="mt-4">
          Since {when(code.behind.since)} the newest changes of the app are not in the ZIP. A download still works and gives
          version {code.version}. A developer has to update client-edition/ and commit.
        </Alert>
      )}

      {state === 'older' && (
        <div className="mt-4 rounded-lg border border-cobalt-100 bg-cobalt-50 p-4 text-sm">
          <p className="font-medium text-ink-900">Version {code.version} is newer than theirs</p>
          {news.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-ink-600">
              {news.map(text => <li key={text}>{text}</li>)}
            </ul>
          )}
          <p className="mt-2 text-ink-600 text-pretty">
            Download it below to give it to them. If you do not, their copy goes on as it is.
          </p>
        </div>
      )}

      <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium text-ink-800">In the ZIP</p>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-ink-600">
            <li>Careers page, candidate tests, interviews and offers</li>
            <li>Recruiter panel, and an admin panel with team, licence, support and AI usage</li>
            <li>The Help chat, with answers for their candidates</li>
            <li>A setup guide in pictures, README, licence text and .env.example files</li>
          </ul>
        </div>
        <div>
          <p className="font-medium text-ink-800">Not in the ZIP</p>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-ink-600">
            <li>Super admin, customers and client domains</li>
            <li>Our .env, keys and databases</li>
            <li>Candidates and results collected so far</li>
          </ul>
        </div>
      </div>

      <dl className="mt-4 grid gap-3 border-t border-ink-100 pt-4 text-sm sm:grid-cols-3">
        {[
          ['Newest version', code?.version || 'Not known'],
          ['Version they have', !d.codeDownload ? 'None' : have || 'From before versions were kept'],
          ['Licence ends', licensed ? when(licence.endsAt) : 'Not set'],
          ['Code last downloaded', last(d.codeDownload)],
          ['Key last downloaded', last(d.licenceKeyDownload)],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-ink-400">{k}</dt>
            <dd className="mt-0.5 break-words text-ink-800">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button loading={busy === 'code'} disabled={!ready || !!busy || state === 'changed'} onClick={() => download('code', deploymentsAPI.downloadCode)}>
          Download code (ZIP)
        </Button>
        <Button variant="secondary" loading={busy === 'key'} disabled={!ready || !!busy} onClick={() => download('key', deploymentsAPI.downloadLicenceKey)}>
          Download licence key
        </Button>
      </div>
      <p className="mt-3 text-xs text-ink-500 text-pretty">
        After the end date their copy is read-only until they put in a new licence. To renew, extend the licence, download the
        licence key and send the file. They paste both lines into their .env and restart; no new ZIP is needed.
        Someone who has the code can take the licence check out, so have a signed agreement before you send it.
      </p>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-3 border-t border-ink-100 pt-4">
        <div className="min-w-0 flex-1 text-sm text-ink-500">
          <p className="font-medium text-ink-800">Did their developer change the code?</p>
          <p className="mt-1 text-pretty">
            {d.codeChanged
              ? `Marked ${when(d.codeChanged.at)}${d.codeChanged.by ? ` by ${d.codeChanged.by}` : ''}. They get no newer code. Their licence, and new licence keys, go on as before.`
              : 'Then mark it here, and they get no newer code. Their admin panel says on the Licence page whether any file was changed: ask for a screenshot before you send a new version.'}
          </p>
        </div>
        {d.codeChanged
          ? <Button size="sm" variant="secondary" loading={busy === 'changed'} disabled={!!busy} onClick={() => setChanged(false)}>Undo</Button>
          : <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setConfirming(true)}>They changed it</Button>}
      </div>

      {confirming && (
        <ConfirmDialog
          title={`No newer code for ${d.clientName}?`}
          description="The code can then not be downloaded for them any more. Their copy keeps working, and you can still renew their licence. You can undo this here."
          confirmLabel="Stop new versions"
          loading={busy === 'changed'}
          onConfirm={() => setChanged(true)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

function ChecklistItem({ n, done, title, children }) {
  return (
    <li className="flex gap-3">
      <span
        className={`mt-0.5 grid h-6 w-6 flex-shrink-0 place-items-center rounded-full font-mono text-2xs font-semibold ${
          done ? 'bg-pass-500 text-white' : 'border border-ink-200 bg-white text-ink-500'
        }`}
      >
        {done ? <CheckIcon className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 pb-4">
        <p className={`text-sm font-medium ${done ? 'text-ink-500' : 'text-ink-900'}`}>{title}</p>
        {children && <div className="mt-1.5 space-y-2 text-xs text-ink-500">{children}</div>}
      </div>
    </li>
  );
}

function DeploymentDetail({ id, onBack, onChanged, onDeleted }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [setup, setSetup] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [checking, setChecking] = useState(false);
  const [statusBusy, setStatusBusy] = useState('');
  const [confirmLive, setConfirmLive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [tab, setTab] = useState('nginx');
  const [guideBusy, setGuideBusy] = useState(false);
  // Open the instructions for the hosting the last check recognised.
  const hosting = d?.lastCheck?.hosting;
  useEffect(() => {
    if (SNIPPET_TABS.some(t => t.value === hosting)) setTab(hosting);
  }, [hosting]);

  const load = useCallback(() => {
    setLoadError('');
    deploymentsAPI.get(id)
      .then(res => { setD(res.deployment); setSetup(res.setup); })
      .catch(err => setLoadError(errorMessage(err, 'This client domain could not be loaded.')));
  }, [id]);
  useEffect(load, [load]);

  // Counts from the client database. Extra information, so a failure is said
  // in its own card and does not stop the page.
  const [stats, setStats] = useState(undefined);
  useEffect(() => {
    let cancelled = false;
    deploymentsAPI.stats(id)
      .then(s => { if (!cancelled) setStats(s); })
      .catch(() => { if (!cancelled) setStats(false); });
    return () => { cancelled = true; };
  }, [id, d?.ownerEmail, d?.dataCopy?.at]);

  const [logins, setLogins] = useState(undefined);
  useEffect(() => {
    let cancelled = false;
    deploymentsAPI.logins(id)
      .then(l => { if (!cancelled) setLogins(l); })
      .catch(() => { if (!cancelled) setLogins(false); });
    return () => { cancelled = true; };
  }, [id]);

  const [aiProviders, setAiProviders] = useState(undefined);
  useEffect(() => {
    let cancelled = false;
    deploymentsAPI.ai(id).usage()
      .then(r => { if (!cancelled) setAiProviders(r.providers); })
      .catch(() => { if (!cancelled) setAiProviders(false); });
    return () => { cancelled = true; };
  }, [id]);

  const accept = useCallback((res) => {
    if (res?.deployment) {
      setD(res.deployment);
      onChanged(res.deployment);
    }
    if (res?.setup) setSetup(res.setup);
  }, [onChanged]);

  const snippets = useMemo(() => (d ? allSnippets(d, setup || {}) : null), [d, setup]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="btn-ghost -ml-3"><ArrowLeftIcon /> All client domains</button>
        <Alert tone="error" title="Could not load">{loadError}</Alert>
      </div>
    );
  }
  if (!d) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  async function setStatus(next) {
    if (next === d.status || statusBusy) return;
    if (next === 'live' && !d.lastCheck?.ok && !confirmLive) {
      setConfirmLive(true);
      return;
    }
    setConfirmLive(false);
    setStatusBusy(next);
    try {
      accept(await deploymentsAPI.update(d.id, { status: next }));
      toast.success(next === 'live'
        ? `${d.publicUrl} is live.${hasLogins ? '' : ' Now create the admin and recruiter logins below.'}`
        : next === 'paused' ? `${d.publicUrl} is paused.` : 'Moved back to draft.');
    } catch (err) {
      toast.error(errorMessage(err, 'The status could not be changed.'));
    } finally {
      setStatusBusy('');
    }
  }

  async function runCheck() {
    setChecking(true);
    try {
      const res = await deploymentsAPI.check(d.id);
      accept(res);
      if (res.check?.ok) toast.success('Connection check passed.');
      else toast.error('The connection check found a problem. The failing step says what to fix.');
    } catch (err) {
      toast.error(errorMessage(err, 'The check could not run.'));
    } finally {
      setChecking(false);
    }
  }

  async function downloadGuide() {
    setGuideBusy(true);
    try {
      toast.success(`${await deploymentsAPI.downloadSetupGuide(d.id, snippets)} downloaded.`);
    } catch (err) {
      toast.error(errorMessage(err, 'The guide could not be made. Try again.'));
    } finally {
      setGuideBusy(false);
    }
  }

  async function save(payload) {
    setSaving(true);
    setFormError('');
    try {
      accept(await deploymentsAPI.update(d.id, payload));
      toast.success('Changes saved.');
      setEditing(false);
    } catch (err) {
      const message = errorMessage(err, 'The changes could not be saved.');
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await deploymentsAPI.remove(d.id);
      toast.success(`${d.clientName}'s client domain was deleted.`);
      onDeleted(d.id);
    } catch (err) {
      toast.error(errorMessage(err, 'It could not be deleted.'));
      setDeleting(false);
    }
  }

  const steps = d.lastCheck?.details || [];
  const licence = d.owner?.licence;
  const licensed = licence?.kind === 'licensed' && licence.active;
  const hasAccount = !!d.ownerEmail && !d.owner?.missing;
  const hasLogins = ['admin', 'recruiter'].every(role => (logins || []).some(l => l.role === role));
  const hasAiKey = (aiProviders || []).some(p => p.configured);
  const customerHref = `/admin/customers/${encodeURIComponent(d.ownerEmail)}`;
  const proxyWorks = steps.some(s => s.step === 'Is the AI4RECRUIT app' && s.ok);
  const previewHref = `${window.location.origin}${d.basePath === '/' ? '' : d.basePath}/?deployment=${encodeURIComponent(d.publicUrl)}`;
  const robotsLine = `Sitemap: ${d.sitemapUrl || `${d.publicUrl}/sitemap.xml`}`;

  return (
    <div className="space-y-6">
      <button type="button" onClick={onBack} className="btn-ghost -ml-3"><ArrowLeftIcon /> All client domains</button>

      {/* ── Header ── */}
      <div className="card">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid h-12 w-12 flex-shrink-0 place-items-center overflow-hidden rounded-xl border border-ink-100 bg-white">
            {d.brand?.logoUrl
              ? <img src={d.brand.logoUrl} alt="" className="max-h-8 max-w-[40px] object-contain" />
              : <span className="font-display text-lg font-semibold" style={{ color: d.brand?.primaryColor || '#1F3AE0' }}>{(d.clientName || '?').charAt(0).toUpperCase()}</span>}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold text-ink-900">{d.clientName}</h2>
              <StatusBadge status={d.status} />
            </div>
            <a href={d.publicUrl} target="_blank" rel="noreferrer" className="mt-0.5 inline-block break-all font-mono text-sm text-cobalt-700 hover:underline">
              {d.publicUrl}
            </a>
            <p className="mt-2 text-xs text-ink-500">
              Account <span className="font-medium text-ink-700">{d.owner?.company || d.owner?.name || d.ownerEmail || 'not created yet'}</span>
              {d.owner?.company || d.owner?.name ? ` (${d.ownerEmail})` : ''}
              {d.owner?.missing && <span className="ml-1 text-fail-600">- this account no longer exists</span>}
              {' · '}added {when(d.createdAt)}{d.createdBy ? ` by ${d.createdBy}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={previewHref} target="_blank" rel="noreferrer" className="btn-secondary btn-sm" title="Opens this client's site on our own host, even before it is live">
              <EyeIcon className="h-3.5 w-3.5" /> Preview
            </a>
            <a href={d.publicUrl} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">
              <WindowIcon className="h-3.5 w-3.5" /> Open address
            </a>
          </div>
        </div>

        {/* Status */}
        <div className="mt-6 border-t border-ink-100 pt-5">
          <p className="label">Status</p>
          <div role="radiogroup" aria-label="Status" className="inline-flex rounded-lg border border-ink-200 bg-ink-50 p-1">
            {Object.entries(STATUS).map(([value, s]) => {
              const active = d.status === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!!statusBusy}
                  onClick={() => setStatus(value)}
                  className={`inline-flex items-center gap-2 rounded-md px-4 py-1.5 text-sm font-medium transition ${
                    active ? 'bg-white text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-800'
                  }`}
                >
                  {statusBusy === value && <Spinner size="xs" tone="ink" />}
                  {s.label}
                </button>
              );
            })}
          </div>
          <p className="hint">{(STATUS[d.status] || STATUS.draft).hint}</p>

          {confirmLive && (
            <div className="mt-4 rounded-lg border border-warn-100 bg-warn-50 p-4 text-sm text-warn-700">
              <p className="font-medium">
                {d.lastCheck ? 'The last connection check did not pass.' : 'The connection has not been checked yet.'}
              </p>
              <p className="mt-1 opacity-90">
                Going live lets {d.origin} call the API and opens {d.publicUrl} to candidates.
                If the client&apos;s proxy rule is not working, candidates will land on a broken page.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" loading={checking} onClick={runCheck} variant="secondary">Check connection first</Button>
                <Button size="sm" onClick={() => setStatus('live')} loading={statusBusy === 'live'}>Set live anyway</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmLive(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <LoginsCard
            d={d}
            logins={logins}
            clientDatabase={!!setup?.clientDatabase}
            onChange={(res) => { setLogins(res.logins); accept(res); }}
          />

          {/* ── Their candidates ── */}
          <div className="card">
            <h3 className="text-base font-semibold text-ink-900">Candidates at {d.clientName}</h3>
            <p className="mt-1 text-sm text-ink-500">Counts from the client database. Names and answers stay in the client&apos;s own admin panel.</p>
            {stats === undefined && <Skeleton className="mt-4 h-16 w-full" />}
            {stats === false && <p className="mt-4 text-sm text-fail-700">The counts could not be loaded. Reload the page to try again.</p>}
            {stats === null && <p className="mt-4 text-sm text-ink-500">{setup?.clientDatabase ? 'Counts appear once the first login exists.' : 'The client database is not connected yet. See step 1 of the checklist.'}</p>}
            {stats && (
              <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  ['Candidates', stats.students.total],
                  ['Completed', stats.students.completed],
                  ['Shortlisted', stats.students.shortlisted],
                  ['Assessments', stats.assessments.total],
                  ['Job applicants', stats.jobs.applicants],
                  ['Interviews', stats.interviews.total],
                  ['Offers', stats.offers.total],
                  ['Active this week', stats.students.activeThisWeek],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-ink-500">{k}</dt>
                    <dd className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink-900">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {setup?.clientDatabase && hasAccount && <CopiedData d={d} onDone={accept} />}
          </div>

          {setup?.clientDatabase && <AiKeysCard d={d} providers={aiProviders} onChange={setAiProviders} />}

          {/* ── Check ── */}
          <div className="card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-ink-900">Connection check</h3>
                <p className="mt-1 text-sm text-ink-500">
                  Fetches {d.publicUrl}/ from our server and checks that it is our app and that its scripts load.
                </p>
              </div>
              <Button onClick={runCheck} loading={checking} size="sm">
                {checking ? 'Checking…' : 'Check connection'}
              </Button>
            </div>
            <div className="mt-5"><CheckSteps check={d.lastCheck} /></div>
          </div>

          {/* ── Setup snippets ── */}
          <div className="card-flush">
            <div className="p-6 pb-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-base font-semibold text-ink-900">Setup for {d.clientName}&apos;s web team</h3>
                <Button size="sm" variant="secondary" loading={guideBusy} onClick={downloadGuide}>Download setup guide (PDF)</Button>
              </div>
              <p className="mt-1 text-sm text-ink-500 text-pretty">
                One rule on their edge: every request under <code className="font-mono text-ink-700">{d.basePath === '/' ? '/' : `${d.basePath}/`}</code> goes
                to <code className="font-mono text-ink-700">{setup?.upstream || 'our frontend'}</code> with the path kept, plus one for the sitemap.
                Send them the PDF, which has every hosting with their address filled in, or only the tab that matches. If their
                hosting cannot forward a path, use Own subdomain: that works everywhere.
              </p>
            </div>
            <Tabs tabs={SNIPPET_TABS} value={tab} onChange={setTab} className="mt-4 flex-wrap px-4 [&>button]:whitespace-nowrap" />
            <div className="p-4">
              <div className="flex items-center justify-between gap-3 rounded-t-lg bg-ink-800 px-4 py-2">
                <span className="font-mono text-2xs uppercase tracking-eyebrow text-ink-300">
                  {SNIPPET_TABS.find(t => t.value === tab)?.label}
                </span>
                <CopyButton text={snippets[tab]} label="Copy" />
              </div>
              <pre className="max-h-[460px] overflow-auto rounded-b-lg bg-ink-900 p-4 font-mono text-xs leading-relaxed text-ink-100">
                {snippets[tab]}
              </pre>
            </div>
          </div>

          {/* ── Edit ── */}
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-ink-900">Details and branding</h3>
                <p className="mt-1 text-sm text-ink-500">Address, linked account, logo, colour, SEO and landing text.</p>
              </div>
              {!editing && <Button variant="secondary" size="sm" onClick={() => { setFormError(''); setEditing(true); }}>Edit</Button>}
            </div>
            {editing ? (
              <div className="mt-6">
                <DeploymentForm formId="edit-deployment" initial={d} onSubmit={save} serverError={formError} />
                <div className="mt-6 flex justify-end gap-2 border-t border-ink-100 pt-4">
                  <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
                  <Button type="submit" form="edit-deployment" loading={saving}>Save changes</Button>
                </div>
              </div>
            ) : (
              <dl className="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                {[
                  ['Brand name', d.brand?.name || d.clientName],
                  ['Primary colour', d.brand?.primaryColor || 'Default'],
                  ['Logo', d.brand?.logoUrl || 'Client name in type'],
                  ['Tab icon', d.brand?.faviconUrl || (d.brand?.logoUrl ? 'Same as the logo' : 'First letter of the name')],
                  ['SEO title', d.seo?.title || `${d.sectionName || sectionName(d.basePath)} | ${d.brand?.name || d.clientName}`],
                  ['SEO description', d.seo?.description || 'Default'],
                  ['Headline', d.landing?.headline || 'Default'],
                  ['Notes', d.notes || '-'],
                  ['Last changed', `${when(d.updatedAt)}${d.updatedBy ? ` by ${d.updatedBy}` : ''}`],
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs text-ink-400">{k}</dt>
                    <dd className="mt-0.5 break-words text-ink-800">
                      {k === 'Primary colour' && d.brand?.primaryColor && (
                        <span className="mr-1.5 inline-block h-3 w-3 rounded-sm align-middle" style={{ backgroundColor: d.brand.primaryColor }} />
                      )}
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <CodeCard
            d={d}
            code={setup?.code}
            signing={!!setup?.licenceSigning}
            licensed={licensed}
            licence={licence}
            customerHref={customerHref}
            onDownloaded={load}
            onUpdated={accept}
          />
        </div>

        {/* ── Aside ── */}
        <aside className="space-y-6">
          <div className="card">
            <h3 className="text-base font-semibold text-ink-900">Go-live checklist</h3>
            <ol className="mt-4">
              <ChecklistItem n={1} done={!!setup?.clientDatabase} title="Client database connected">
                <p>
                  {setup?.clientDatabase
                    ? 'Candidates and assessments on this address are kept in the client database, apart from ours.'
                    : 'On Render, open the API service, then Environment. Add CLIENT_DATABASE_URL and CLIENT_DIRECT_URL, and save to redeploy. Needed once, for all clients.'}
                </p>
              </ChecklistItem>
              <ChecklistItem n={2} done={hasLogins} title="Create the admin and recruiter logins">
                <p>{hasLogins ? 'Both panels have their own login.' : 'Under Logins on this page, one for each panel.'}</p>
              </ChecklistItem>
              <ChecklistItem n={3} done={licensed} title="Set the licence dates">
                <p>
                  {!hasAccount
                    ? 'After the first login exists, set its dates on the customer page.'
                    : licensed
                    ? `Licensed until ${when(licence.endsAt)}. After that the account is read-only until you renew it.`
                    : licence?.kind === 'legacy'
                      ? 'No licence is set, so this account never expires. Set the dates to have it turn read-only at the end.'
                      : licence?.kind === 'trial' && licence.active
                        ? `On trial until ${when(licence.endsAt)}, then read-only.`
                        : 'This account is read-only until you set or renew its licence.'}
                </p>
                {hasAccount && <p><Link to={customerHref} className="font-medium text-cobalt-700 hover:underline">{licensed ? 'Open the customer' : 'Set the licence'}</Link></p>}
              </ChecklistItem>
              <ChecklistItem n={4} done={hasAiKey} title="Enter their AI keys">
                <p>{hasAiKey ? 'Their admin sees what each key uses under AI usage.' : 'Under AI keys on this page. Without one, their AI runs on our keys.'}</p>
              </ChecklistItem>
              <ChecklistItem n={5} done={proxyWorks} title={`${d.clientName} adds the proxy rule`}>
                <p>{hosting ? `Their site runs on ${SNIPPET_TABS.find(t => t.value === hosting)?.label || hosting}, so that tab is open under Setup. ` : ''}Send them the setup guide (PDF) or the tab for their hosting. Ask for {d.basePath === '/' ? 'the whole site' : d.basePath} first on a staging path if they prefer.</p>
              </ChecklistItem>
              <ChecklistItem n={6} done={!!d.lastCheck?.ok} title="Check connection passes">
                <p>Every required step green. A failed step lists how to fix it. Advice steps (camera, sitemap) are worth fixing before launch.</p>
              </ChecklistItem>
              <ChecklistItem n={7} done={d.status === 'live'} title="Set the status to Live">
                <p>The client&apos;s site then loads, and invitations sent from its recruiter panel link there.</p>
              </ChecklistItem>
              <ChecklistItem n={8} done={false} title={`Hand over to ${d.clientName}`}>
                <p>Admin panel, for their candidates, licence, AI usage and privacy requests:</p>
                <CopyLine value={`${d.publicUrl}/admin/login`} />
                <p>Recruiter panel:</p>
                <CopyLine value={`${d.publicUrl}/login`} />
                <p>Each panel uses its own login from step 2.</p>
              </ChecklistItem>
              <ChecklistItem n={9} done={false} title="They submit the sitemap to Google">
                <p>In their Search Console, submit:</p>
                <CopyLine value={d.sitemapUrl || `${d.publicUrl}/sitemap.xml`} />
                <p>and add this line to {d.origin}/robots.txt:</p>
                <CopyLine value={robotsLine} />
                <p>Then URL Inspection, Request indexing on {d.publicUrl}/.</p>
              </ChecklistItem>
            </ol>
          </div>

          <div className="card">
            <h3 className="text-base font-semibold text-ink-900">Danger zone</h3>
            {!confirmDelete ? (
              <>
                <p className="mt-1 text-sm text-ink-500">Removes this configuration. Pausing is usually what you want.</p>
                <Button variant="secondary" size="sm" className="mt-4 text-fail-700" onClick={() => setConfirmDelete(true)}>
                  <TrashIcon className="h-3.5 w-3.5" /> Delete client domain
                </Button>
              </>
            ) : (
              <div className="mt-3 rounded-lg border border-fail-100 bg-fail-50 p-4 text-sm text-fail-700">
                <p className="font-medium">Delete {d.clientName}&apos;s client domain?</p>
                <p className="mt-1 opacity-90">
                  {d.publicUrl} will show &quot;This page is not configured&quot; straight away, and links already sent to candidates
                  stop working. The customer account and the candidates' data are not touched.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="danger" size="sm" loading={deleting} onClick={remove}>Yes, delete it</Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={deleting}>Keep it</Button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ── List ──────────────────────────────────────────────────────────────── */

function HowItWorks({ onAdd }) {
  return (
    <EmptyState
      title="No client domains yet"
      description="Put AI4RECRUIT on a client's own website, such as www.example.com/ta, branded as theirs and found in Google under their name. Add the address and the customer account here, send the client's web team one proxy rule, check the connection and set it live. No rebuild per client."
      action={<Button onClick={onAdd}><PlusIcon /> Add client domain</Button>}
    />
  );
}

export default function AdminDeployments() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id');
  const [list, setList] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');

  const load = useCallback(() => {
    setLoadError('');
    deploymentsAPI.list()
      .then(res => setList(res.data || []))
      .catch(err => setLoadError(errorMessage(err, 'Client domains could not be loaded.')));
  }, []);
  useEffect(load, [load]);

  const open = (id) => setParams(id ? { id } : {});

  const onChanged = useCallback((updated) => {
    setList(current => (current ? current.map(x => (x.id === updated.id ? updated : x)) : current));
  }, []);

  async function create(payload) {
    setSaving(true);
    setCreateError('');
    try {
      const res = await deploymentsAPI.create(payload);
      setList(current => [res.deployment, ...(current || [])]);
      setCreating(false);
      toast.success(`${res.deployment.clientName} added as a draft. Send their web team the setup below.`);
      open(res.deployment.id);
    } catch (err) {
      const message = errorMessage(err, 'The client domain could not be added.');
      setCreateError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  const counts = useMemo(() => (list || []).reduce((acc, d) => {
    acc[d.status] = (acc[d.status] || 0) + 1;
    return acc;
  }, {}), [list]);

  const addButton = (
    <Button size="sm" onClick={() => { setCreateError(''); setCreating(true); }}>
      <PlusIcon className="h-3.5 w-3.5" /> Add client domain
    </Button>
  );

  return (
    <AdminShell
      title="Client domains"
      description="AI4RECRUIT on a client's own website, e.g. example.com/ta"
      actions={selectedId ? null : (
        <>
          <button type="button" onClick={load} className="text-sm text-cobalt-600 hover:underline">Refresh</button>
          {addButton}
        </>
      )}
    >
      {selectedId ? (
        <DeploymentDetail
          key={selectedId}
          id={selectedId}
          onBack={() => open(null)}
          onChanged={onChanged}
          onDeleted={(id) => { setList(current => (current || []).filter(x => x.id !== id)); open(null); }}
        />
      ) : (
        <div className="space-y-6">
          {loadError && <Alert tone="error" title="Could not load">{loadError}</Alert>}

          {list && list.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
              {['live', 'draft', 'paused'].map(s => (
                <div key={s} className="card py-4">
                  <p className="eyebrow">{STATUS[s].label}</p>
                  <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-ink-900">{counts[s] || 0}</p>
                </div>
              ))}
            </div>
          )}

          {!list && !loadError && (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          )}

          {list && list.length === 0 && <HowItWorks onAdd={() => { setCreateError(''); setCreating(true); }} />}

          {list && list.length > 0 && (
            <div className="card-flush overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b border-ink-100 bg-ink-50/60">
                  <tr>
                    <th className="table-head px-5 py-3 text-left">Client</th>
                    <th className="table-head px-5 py-3 text-left">Public URL</th>
                    <th className="table-head px-5 py-3 text-left">Account</th>
                    <th className="table-head px-5 py-3 text-left">Status</th>
                    <th className="table-head px-5 py-3 text-left">Last check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {list.map(d => (
                    <tr
                      key={d.id}
                      tabIndex={0}
                      onClick={() => open(d.id)}
                      onKeyDown={e => { if (e.key === 'Enter') open(d.id); }}
                      className="cursor-pointer transition-colors hover:bg-ink-50/60 focus-visible:bg-ink-50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span
                            className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg font-display text-sm font-semibold text-white"
                            style={{ backgroundColor: d.brand?.primaryColor || '#1F3AE0' }}
                            aria-hidden="true"
                          >
                            {(d.clientName || '?').charAt(0).toUpperCase()}
                          </span>
                          <span className="font-medium text-ink-900">{d.clientName}</span>
                        </div>
                      </td>
                      <td className="max-w-[280px] px-5 py-3.5">
                        <span className="block truncate font-mono text-xs text-ink-700" title={d.publicUrl}>{d.publicUrl}</span>
                      </td>
                      <td className="max-w-[220px] px-5 py-3.5">
                        <span className="block truncate text-ink-700">{d.owner?.company || d.owner?.name || d.ownerEmail || 'No account yet'}</span>
                        <span className="block truncate text-xs text-ink-400">{d.ownerEmail}</span>
                      </td>
                      <td className="px-5 py-3.5"><StatusBadge status={d.status} /></td>
                      <td className="px-5 py-3.5"><CheckSummary check={d.lastCheck} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {creating && (
        <Modal
          title="Add client domain"
          description="It starts as a draft. Nothing is served until you set it live."
          size="xl"
          onClose={() => { if (!saving) setCreating(false); }}
          footer={(
            <>
              <Button variant="ghost" onClick={() => setCreating(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" form="create-deployment" loading={saving}>Add as draft</Button>
            </>
          )}
        >
          <DeploymentForm formId="create-deployment" initial={null} onSubmit={create} serverError={createError} />
        </Modal>
      )}
    </AdminShell>
  );
}
