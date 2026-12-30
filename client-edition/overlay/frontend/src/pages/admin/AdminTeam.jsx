// Who can sign in: admins and recruiters. Add a login, set a new password for
// one, or remove it.

import { useEffect, useState } from 'react';
import AdminPanel, { Table, day, useLoad } from '../../components/admin/AdminPanel.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import { errorMessage } from '../../api.js';
import { adminAPI, getAdmin } from '../../lib/admin.js';
import { licenceStatus } from '../../lib/licence.js';
import { useToast } from '../../lib/toast.jsx';
import {
  Alert, Badge, Button, Card, CardHeader, Field, Input, Modal, PasswordInput, Select, Skeleton,
} from '../../components/ui/index.jsx';

const MIN_PASSWORD = 8;
const EMPTY = { role: 'recruiter', name: '', email: '', password: '' };

export default function AdminTeam() {
  const toast = useToast();
  const { data, error, loading } = useLoad(adminAPI.team);
  const [logins, setLogins] = useState(null);
  const [changing, setChanging] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (data) setLogins(data.logins); }, [data]);

  async function remove() {
    setBusy(true);
    try {
      setLogins((await adminAPI.removeLogin(removing.id)).logins);
      toast.success(`${removing.email} can no longer sign in.`);
      setRemoving(null);
    } catch (err) {
      toast.error(errorMessage(err, 'That login could not be removed.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminPanel title="Team" description="Who can sign in to the admin and recruiter panels">
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && !logins && <Skeleton className="h-56 w-full" />}
      {logins && (
        <div className="space-y-6">
          <AddLogin onAdded={setLogins} />
          <Table head={['Name', 'Role', 'Added', 'Last sign-in', '']}>
            {logins.map(l => (
              <tr key={l.id}>
                <td className="px-5 py-3.5">
                  <p className="font-medium text-ink-900">
                    {l.name}{l.id === data.you && <span className="font-normal text-ink-400"> (you)</span>}
                  </p>
                  <p className="text-xs text-ink-500">{l.email}</p>
                </td>
                <td className="px-5 py-3.5">
                  <Badge tone={l.role === 'admin' ? 'blue' : 'neutral'}>{l.role === 'admin' ? 'Admin' : 'Recruiter'}</Badge>
                </td>
                <td className="px-5 py-3.5 text-ink-500">{day(l.createdAt)}</td>
                <td className="px-5 py-3.5 text-ink-500">{l.lastLoginAt ? day(l.lastLoginAt) : 'Not yet'}</td>
                <td className="px-5 py-3.5">
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setChanging(l)} className="btn-secondary btn-sm whitespace-nowrap">New password</button>
                    {l.id !== data.you && (
                      <button type="button" onClick={() => setRemoving(l)} className="btn-ghost btn-sm text-fail-600">Remove</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {changing && <NewPassword login={changing} onClose={() => setChanging(null)} onSaved={setLogins} />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.email}?`}
          description="They are signed out straight away and cannot sign in again. The assessments and candidates they worked on stay."
          confirmLabel="Remove login"
          loading={busy}
          onConfirm={remove}
          onCancel={() => setRemoving(null)}
        />
      )}
    </AdminPanel>
  );
}

function AddLogin({ onAdded }) {
  const toast = useToast();
  const { readOnly } = licenceStatus(getAdmin()?.licence);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    const problems = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) problems.email = 'Enter a valid email address.';
    if (form.password.length < MIN_PASSWORD) problems.password = `Use at least ${MIN_PASSWORD} characters.`;
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setSaving(true);
    try {
      const { login, logins } = await adminAPI.addLogin({
        role: form.role, email: form.email.trim(), password: form.password, name: form.name.trim() || undefined,
      });
      onAdded(logins);
      setForm(EMPTY);
      toast.success(`Login created for ${login.email}. Share the password with them.`);
    } catch (err) {
      toast.error(errorMessage(err, 'That login could not be created.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Add a login"
        description="Recruiters create assessments and run the hiring. Admins see everything on this panel and manage the team."
      />
      <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Role">
          {(p) => (
            <Select {...p} value={form.role} onChange={set('role')}>
              <option value="recruiter">Recruiter</option>
              <option value="admin">Admin</option>
            </Select>
          )}
        </Field>
        <Field label="Name" hint="Candidates see a recruiter's name on invitations.">
          {(p) => <Input {...p} value={form.name} onChange={set('name')} autoComplete="off" />}
        </Field>
        <Field label="Email" required error={errors.email}>
          {(p) => <Input {...p} type="email" value={form.email} onChange={set('email')} autoComplete="off" />}
        </Field>
        <Field label="Password" required error={errors.password} hint={`At least ${MIN_PASSWORD} characters. They can change it later.`}>
          {(p) => <PasswordInput {...p} value={form.password} onChange={set('password')} autoComplete="new-password" />}
        </Field>
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" loading={saving} disabled={readOnly} title={readOnly ? 'Paused while this site is read-only' : undefined}>
            Create login
          </Button>
        </div>
      </form>
    </Card>
  );
}

function NewPassword({ login, onClose, onSaved }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setSaving(true);
    try {
      onSaved((await adminAPI.setLoginPassword(login.id, password)).logins);
      toast.success(`New password set for ${login.email}.`);
      onClose();
    } catch (err) {
      setError(errorMessage(err, 'The password could not be changed.'));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="New password"
      description={`For ${login.email}. Their other sessions are signed out.`}
      size="sm"
      onClose={saving ? () => {} : onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="new-password" loading={saving}>Save password</Button>
        </>
      )}
    >
      <form id="new-password" onSubmit={submit} noValidate>
        <Field label="New password" required error={error}>
          {(p) => <PasswordInput {...p} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" autoFocus />}
        </Field>
      </form>
    </Modal>
  );
}
