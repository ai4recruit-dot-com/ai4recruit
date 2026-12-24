import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../../api.js';
import { clientAdminAPI } from '../../lib/clientAdmin.js';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import { useToast } from '../../lib/toast.jsx';
import { Alert, Button, Field, Input, Logo, PasswordInput } from '../../components/ui/index.jsx';

/** Admin sign-in on a client's own address. The account is the one the client domain is linked to. */
export default function ClientAdminLogin() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const next = params.get('next');
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useSeo({ title: 'Admin sign in', description: `${brand.name} admin panel`, noindex: true });
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!form.email.trim() || !form.password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await clientAdminAPI.login({ email: form.email.trim(), password: form.password });
      navigate(next && next.startsWith('/admin') ? next : '/admin', { replace: true });
    } catch (err) {
      const message = errorMessage(err, 'Could not sign in. Try again.');
      setError(message);
      toast.error(message);
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-paper px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Logo to="/" size="lg" />
          <h1 className="mt-5 font-display text-xl font-semibold text-ink-900">Admin sign in</h1>
          <p className="mt-1 text-sm text-ink-500">Students and assessments at {brand.name}</p>
        </div>
        <form onSubmit={submit} className="card space-y-4" noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Email" required>
            {(p) => <Input {...p} type="email" autoComplete="username" autoFocus value={form.email} onChange={set('email')} />}
          </Field>
          <Field label="Password" required>
            {(p) => <PasswordInput {...p} autoComplete="current-password" value={form.password} onChange={set('password')} />}
          </Field>
          <Button type="submit" loading={loading} className="w-full">Sign in</Button>
        </form>
        <p className="mt-5 flex justify-center gap-4 text-sm text-ink-500">
          <Link to="/forgot-password" className="hover:text-ink-900">Forgot password</Link>
          <Link to="/login" className="hover:text-ink-900">Recruiter log in</Link>
        </p>
      </div>
    </main>
  );
}
