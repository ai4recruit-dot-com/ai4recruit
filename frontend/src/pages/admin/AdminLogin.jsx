import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { adminAPI, errorMessage } from '../../api.js';
import { saveAdminAuth } from '../../lib/adminAuth.js';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import { LogoMark, EyeIcon, EyeOffIcon } from '../../components/ui/index.jsx';

/**
 * Admin sign-in.
 *
 * Sign-in only - there is deliberately no "create an admin account" link.
 * Registration is an API call gated on the server's ADMIN_TOKEN, so an admin
 * can only be created by someone who already holds the server environment. A
 * registration form here would put that behind nothing but a URL.
 */
export default function AdminLogin() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next');

  // The operator console's front door. Never indexable - the rest of the panel
  // gets this from AdminShell, but this screen sits outside it.
  useSeo({ title: 'Super admin sign in', description: `${brand.name} operator panel`, noindex: true });

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');

    if (!form.email.trim() || !form.password) {
      return setError('Enter your admin email and password.');
    }

    setLoading(true);
    try {
      const data = await adminAPI.login({ email: form.email.trim(), password: form.password });
      saveAdminAuth(data.token, data.admin);
      navigate(next && next.startsWith('/admin') ? next : '/admin', { replace: true });
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in. Try again.'));
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-ink-900 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          {/* The real AI4RECRUIT logo, as everywhere else. This screen was the
              last place still drawing its own letter in a coloured box. */}
          <LogoMark className="h-12 mx-auto mb-4" alt="" />
          <h1 className="text-xl font-bold text-white">{brand.name} Super admin</h1>
          <p className="text-sm text-ink-400 mt-1">Internal customer console</p>
        </div>

        <form onSubmit={submit} className="bg-ink-800 border border-ink-700 rounded-2xl p-6 space-y-4">
          {error && (
            <div className="bg-red-950/60 border border-red-900 rounded-lg px-3 py-2.5">
              <p className="text-xs text-red-200">{error}</p>
            </div>
          )}

          <div>
            <label htmlFor="admin-email" className="block text-xs font-medium text-ink-300 mb-1.5">
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              autoFocus
              value={form.email}
              onChange={set('email')}
              placeholder="ops@ai4recruit.com"
              className="w-full bg-ink-900 border border-ink-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-ink-600 focus:outline-none focus:border-cobalt-500 transition-colors"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-medium text-ink-300 mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={form.password}
                onChange={set('password')}
                placeholder="••••••••••"
                className="w-full bg-ink-900 border border-ink-700 rounded-lg pl-3 pr-10 py-2.5 text-sm text-white placeholder-ink-600 focus:outline-none focus:border-cobalt-500 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                title={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-400 hover:text-white focus:outline-none focus-visible:text-white transition-colors"
              >
                {showPassword ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-cobalt-600 hover:bg-cobalt-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold py-2.5 rounded-lg transition-colors"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="text-center text-[11px] text-ink-600 mt-5 leading-relaxed">
          Admin accounts are created through the API with the server&rsquo;s
          <code className="mx-1 px-1 py-0.5 bg-ink-800 rounded text-ink-400">ADMIN_TOKEN</code>.
          <br />
          Contact whoever holds the deployment environment.
        </p>
      </div>
    </div>
  );
}
