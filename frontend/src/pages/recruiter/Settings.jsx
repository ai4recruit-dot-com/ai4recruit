import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../../components/recruiter/AppShell.jsx';
import CompanyBranding from '../../components/recruiter/CompanyBranding.jsx';
import { authAPI, billingAPI, errorMessage } from '../../api.js';
import { getUser, saveAuth, saveUser, clearAuth } from '../../lib/auth.js';
import { brand } from '../../config/brand.js';
import { appPath } from '../../lib/deployment.js';
import { useToast } from '../../lib/toast.jsx';
import {
  Card, CardHeader, Button, Field, Input, Textarea, Select, Alert, Badge, Spinner, PasswordInput } from '../../components/ui/index.jsx';

const LICENCE_LABELS = {
  licensed: 'Annual licence', trial: 'Trial', 'no-trial': 'No licence', legacy: 'Active',
};

/** The licence as "from - to"; the Licence page has the rest. */
function licenceLine(licence) {
  if (!licence) return '';
  const date = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  if (licence.startsAt && licence.endsAt) return `${date(licence.startsAt)} – ${date(licence.endsAt)}`;
  if (licence.kind === 'no-trial') return 'No licence yet.';
  return 'Your account is active.';
}

export default function Settings() {
  const toast = useToast();
  const user = getUser();

  const [name, setName] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);

  // Company details. These are what makes an account a customer record rather
  // than just a login - before they existed there was nothing to identify the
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
  // Who we contact about the licence, and the company's address. Kept in its
  // own form and saved separately from the company profile above.
  const [contact, setContact] = useState({
    contactPerson: user?.contactPerson || '',
    mobile: user?.mobile || '',
    companyAddress: user?.companyAddress || '',
  });
  const [savingContact, setSavingContact] = useState(false);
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
        setContact({
          contactPerson: fresh.contactPerson || '',
          mobile: fresh.mobile || '',
          companyAddress: fresh.companyAddress || '',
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

  async function saveContact(e) {
    e.preventDefault();
    setSavingContact(true);
    try {
      const data = await authAPI.updateProfile({
        contactPerson: contact.contactPerson.trim(),
        mobile: contact.mobile.trim(),
        companyAddress: contact.companyAddress.trim(),
      });
      if (data.token) saveAuth(data.token, data.user);
      else saveUser(data.user);
      toast.success('Contact details saved.');
    } catch (err) {
      toast.error(errorMessage(err, 'Your contact details could not be saved.'));
    } finally {
      setSavingContact(false);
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
      const data = await authAPI.changePassword({
        currentPassword: passwords.currentPassword,
        newPassword: passwords.newPassword,
      });
      // On a client's address the change ends older sessions, this one included.
      if (data?.token) saveAuth(data.token, data.user);
      setPasswords({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed.');
    } catch (err) {
      toast.error(errorMessage(err, 'Your password could not be changed.'));
    } finally {
      setSavingPassword(false);
    }
  }

  const licence = plan?.licence || null;

  return (
    <AppShell title="Settings" description="Your account and licence">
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

        {/* Company - the customer record behind the account */}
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
                  <Input {...props} value={company.companyWebsite} placeholder="example.com"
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

        {/* Company branding - the logo on offer letters. Saves on its own. */}
        <CompanyBranding />

        {/* Contact details - who we contact about the licence */}
        <Card>
          <CardHeader
            title="Contact details"
            description="Who we contact about your licence, and your company's address."
          />
          <form onSubmit={saveContact} className="mt-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Contact person" hint="Who we contact about the licence.">
                {(props) => (
                  <Input {...props} autoComplete="name" value={contact.contactPerson}
                    placeholder="Asha Rao"
                    onChange={e => setContact(c => ({ ...c, contactPerson: e.target.value }))} />
                )}
              </Field>
              <Field label="Mobile number">
                {(props) => (
                  <Input {...props} type="tel" inputMode="tel" autoComplete="tel" value={contact.mobile}
                    placeholder="+91 98765 43210"
                    onChange={e => setContact(c => ({ ...c, mobile: e.target.value }))} />
                )}
              </Field>
            </div>

            <Field label="Company address">
              {(props) => (
                <Textarea {...props} rows={3} autoComplete="street-address" value={contact.companyAddress}
                  placeholder="Street, city, state and PIN code"
                  onChange={e => setContact(c => ({ ...c, companyAddress: e.target.value }))} />
              )}
            </Field>

            <div className="flex justify-end">
              <Button type="submit" loading={savingContact}>Save contact details</Button>
            </div>
          </form>
        </Card>

        {/* Password */}
        <Card>
          <CardHeader title="Password" description="At least 8 characters. You stay signed in on this device." />
          <form onSubmit={changePassword} className="mt-5 space-y-4">
            <Field label="Current password" required error={passwordErrors.currentPassword}>
              {(props) => (
                <PasswordInput {...props} autoComplete="current-password"
 error={passwordErrors.currentPassword}
 value={passwords.currentPassword}
 onChange={e => setPasswords(p => ({ ...p, currentPassword: e.target.value }))} />
              )}
            </Field>
            <Field label="New password" required error={passwordErrors.newPassword}>
              {(props) => (
                <PasswordInput {...props} autoComplete="new-password"
 error={passwordErrors.newPassword}
 value={passwords.newPassword}
 onChange={e => setPasswords(p => ({ ...p, newPassword: e.target.value }))} />
              )}
            </Field>
            <Field label="Confirm new password" required error={passwordErrors.confirm}>
              {(props) => (
                <PasswordInput {...props} autoComplete="new-password"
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

        {/* Licence */}
        <Card>
          <CardHeader
            title="Licence"
            description="Licensed per company, a year at a time, with every feature included."
            action={<Link to="/recruiter/billing" className="btn-secondary btn-sm">View licence</Link>}
          />
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-ink-100 bg-ink-50 px-4 py-3">
            {planLoading ? (
              <Spinner size="sm" />
            ) : (
              <>
                <Badge tone={!licence || licence.active ? (licence?.kind === 'trial' ? 'blue' : 'green') : 'red'}>
                  {LICENCE_LABELS[licence?.kind] || 'Account'}
                </Badge>
                <p className="text-sm text-ink-600">{licenceLine(licence)}</p>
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
              onClick={() => { clearAuth(); window.location.href = appPath('/login'); }}
            >
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
