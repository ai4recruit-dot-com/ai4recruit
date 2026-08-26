import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { authAPI, billingAPI, errorMessage } from '../api.js';
import { getUser, saveAuth, saveUser, clearAuth } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import { useToast } from '../lib/toast.jsx';
import { Card, CardHeader, Button, Field, Input, Select, Alert, Badge, Spinner } from '../components/ui.jsx';

const PLAN_LABELS = { free: 'Starter', growth: 'Growth', scale: 'Scale' };

export default function Settings() {
  const toast = useToast();
  const user = getUser();

  const [name, setName] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);

  // Company details. These are what makes an account a customer record rather
  // than just a login — before they existed there was nothing to identify the
  // business behind an email address.
  const [company, setCompany] = useState({
    companyName: user?.companyName || '',
    companyWebsite: user?.companyWebsite || '',
    industry: user?.industry || '',
    companySize: user?.companySize || '',
    jobTitle: user?.jobTitle || '',
    phone: user?.phone || '',
    country: user?.country || '',
  });
  const [options, setOptions] = useState({ industries: [], companySizes: [] });
  const [savingCompany, setSavingCompany] = useState(false);

  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [passwordErrors, setPasswordErrors] = useState({});
  const [savingPassword, setSavingPassword] = useState(false);

  const [plan, setPlan] = useState(null);
  const [planLoading, setPlanLoading] = useState(true);

  useEffect(() => {
    billingAPI.getPlan()
      .then(setPlan)
      .catch(() => setPlan({ plan: user?.plan || 'free' }))
      .finally(() => setPlanLoading(false));

    // The dropdown values come from the API so the form can only submit what
    // the server will accept.
    authAPI.profileOptions()
      .then(setOptions)
      .catch(() => { /* the selects fall back to free text below */ });

    // localStorage holds whatever was cached at sign-in, which predates these
    // fields for existing accounts. Refresh from the server.
    authAPI.me()
      .then(({ user: fresh }) => {
        if (!fresh) return;
        saveUser(fresh);
        setName(fresh.name || '');
        setCompany({
          companyName: fresh.companyName || '',
          companyWebsite: fresh.companyWebsite || '',
          industry: fresh.industry || '',
          companySize: fresh.companySize || '',
          jobTitle: fresh.jobTitle || '',
          phone: fresh.phone || '',
          country: fresh.country || '',
        });
      })
      .catch(() => { /* keep the cached values */ });
  }, []);

  async function saveCompany(e) {
    e.preventDefault();
    setSavingCompany(true);
    try {
      const data = await authAPI.updateProfile(company);
      if (data.token) saveAuth(data.token, data.user);
      else saveUser(data.user);
      toast.success('Company details saved.');
    } catch (err) {
      toast.error(errorMessage(err, 'Your company details could not be saved.'));
    } finally {
      setSavingCompany(false);
    }
  }

  async function saveName(e) {
    e.preventDefault();
    if (name.trim().length < 2) return toast.error('Enter your full name.');
    setSavingName(true);
    try {
      const data = await authAPI.updateProfile({ name: name.trim() });
      // The name is inside the token, so a rename issues a fresh one.
      if (data.token) saveAuth(data.token, data.user);
      else saveUser(data.user);
      toast.success('Name updated.');
    } catch (err) {
      toast.error(errorMessage(err, 'Your name could not be updated.'));
    } finally {
      setSavingName(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    const errors = {};
    if (!passwords.currentPassword) errors.currentPassword = 'Enter your current password.';
    if (passwords.newPassword.length < 8) errors.newPassword = 'Use at least 8 characters.';
    if (passwords.confirm !== passwords.newPassword) errors.confirm = 'Both passwords must match.';
    setPasswordErrors(errors);
    if (Object.keys(errors).length) return;

    setSavingPassword(true);
    try {
      await authAPI.changePassword({
        currentPassword: passwords.currentPassword,
        newPassword: passwords.newPassword,
      });
      setPasswords({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed.');
    } catch (err) {
      toast.error(errorMessage(err, 'Your password could not be changed.'));
    } finally {
      setSavingPassword(false);
    }
  }

  const currentPlan = plan?.plan || 'free';

  return (
    <AppShell title="Settings" description="Your account and plan">
      <div className="max-w-2xl space-y-6">

        {/* Profile */}
        <Card>
          <CardHeader title="Profile" description="The name candidates see on invitations and offer letters." />
          <form onSubmit={saveName} className="mt-5 space-y-4">
            <Field label="Full name" required>
              {(props) => <Input {...props} value={name} onChange={e => setName(e.target.value)} autoComplete="name" />}
            </Field>
            <Field label="Email" hint="Your email is the account identifier and cannot be changed here.">
              {(props) => <Input {...props} value={user?.email || ''} disabled readOnly />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={savingName}>Save changes</Button>
            </div>
          </form>
        </Card>

        {/* Company — the customer record behind the account */}
        <Card>
          <CardHeader
            title="Company"
            description="Who you hire for. Used on offer letters and to keep your account records complete."
          />
          <form onSubmit={saveCompany} className="mt-5 space-y-4">
            <Field label="Company name">
              {(props) => (
                <Input {...props} value={company.companyName} placeholder="Acme Corp"
                  onChange={e => setCompany(c => ({ ...c, companyName: e.target.value }))} />
              )}
            </Field>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Website">
                {(props) => (
                  <Input {...props} value={company.companyWebsite} placeholder="acme.com"
                    onChange={e => setCompany(c => ({ ...c, companyWebsite: e.target.value }))} />
                )}
              </Field>
              <Field label="Your job title">
                {(props) => (
                  <Input {...props} value={company.jobTitle} placeholder="Head of Talent"
                    onChange={e => setCompany(c => ({ ...c, jobTitle: e.target.value }))} />
                )}
              </Field>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Industry">
                {(props) => (
                  <Select {...props} value={company.industry}
                    onChange={e => setCompany(c => ({ ...c, industry: e.target.value }))}>
                    <option value="">Select an industry</option>
                    {options.industries.map(i => <option key={i} value={i}>{i}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Company size">
                {(props) => (
                  <Select {...props} value={company.companySize}
                    onChange={e => setCompany(c => ({ ...c, companySize: e.target.value }))}>
                    <option value="">Select a size</option>
                    {options.companySizes.map(s => <option key={s} value={s}>{s} employees</option>)}
                  </Select>
                )}
              </Field>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Country">
                {(props) => (
                  <Input {...props} value={company.country} placeholder="India"
                    onChange={e => setCompany(c => ({ ...c, country: e.target.value }))} />
                )}
              </Field>
              <Field label="Phone">
                {(props) => (
                  <Input {...props} type="tel" value={company.phone} placeholder="+91 98765 43210"
                    onChange={e => setCompany(c => ({ ...c, phone: e.target.value }))} />
                )}
              </Field>
            </div>

            <div className="flex justify-end">
              <Button type="submit" loading={savingCompany}>Save company details</Button>
            </div>
          </form>
        </Card>

        {/* Password */}
        <Card>
          <CardHeader title="Password" description="At least 8 characters. You stay signed in on this device." />
          <form onSubmit={changePassword} className="mt-5 space-y-4">
            <Field label="Current password" required error={passwordErrors.currentPassword}>
              {(props) => (
                <Input {...props} type="password" autoComplete="current-password"
                  error={passwordErrors.currentPassword}
                  value={passwords.currentPassword}
                  onChange={e => setPasswords(p => ({ ...p, currentPassword: e.target.value }))} />
              )}
            </Field>
            <Field label="New password" required error={passwordErrors.newPassword}>
              {(props) => (
                <Input {...props} type="password" autoComplete="new-password"
                  error={passwordErrors.newPassword}
                  value={passwords.newPassword}
                  onChange={e => setPasswords(p => ({ ...p, newPassword: e.target.value }))} />
              )}
            </Field>
            <Field label="Confirm new password" required error={passwordErrors.confirm}>
              {(props) => (
                <Input {...props} type="password" autoComplete="new-password"
                  error={passwordErrors.confirm}
                  value={passwords.confirm}
                  onChange={e => setPasswords(p => ({ ...p, confirm: e.target.value }))} />
              )}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={savingPassword}>Change password</Button>
            </div>
          </form>
        </Card>

        {/* Plan */}
        <Card>
          <CardHeader
            title="Plan"
            description="Every feature is currently available on every plan during early access."
            action={<Link to="/pricing" className="btn-secondary btn-sm">View plans</Link>}
          />
          <div className="mt-5 flex items-center gap-3 rounded-lg border border-ink-100 bg-ink-50 px-4 py-3">
            {planLoading ? (
              <Spinner size="sm" />
            ) : (
              <>
                <Badge tone={currentPlan === 'free' ? 'neutral' : 'blue'}>
                  {PLAN_LABELS[currentPlan] || currentPlan}
                </Badge>
                <p className="text-sm text-ink-600">
                  {currentPlan === 'free'
                    ? 'You are on the free plan.'
                    : `Active since ${new Date(plan.planActivatedAt || Date.now()).toLocaleDateString()}.`}
                </p>
              </>
            )}
          </div>
        </Card>

        {/* Sign out */}
        <Card>
          <CardHeader title="Session" description={`Sign out of ${brand.name} on this device.`} />
          <div className="mt-5">
            <Button
              variant="secondary"
              onClick={() => { clearAuth(); window.location.href = '/login'; }}
            >
              Sign out
            </Button>
          </div>
        </Card>

        <Alert tone="info">
          Candidate data can be exported or deleted on request — see the{' '}
          <Link to="/transparency" className="font-medium underline">transparency page</Link> for what is
          stored and for how long.
        </Alert>
      </div>
    </AppShell>
  );
}
