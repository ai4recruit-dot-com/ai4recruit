// Checks the two changes asked for, so neither can quietly regress:
//   · every password field has a show/hide control
//   · the auth pages report failures through a toast, not only inline
import { readFileSync } from 'node:fs';

const out = [];
const check = (label, pass, detail = '') =>
  out.push(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -> ${detail}` : ''}`);

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/* ── The component ───────────────────────────────────────────────────── */
const ui = read('../src/components/ui/index.jsx');
check('PasswordInput exists', ui.includes('export const PasswordInput'));
check('it toggles the input type', ui.includes("type={visible ? 'text' : 'password'}"));
check('the eye icons exist', ui.includes('export const EyeIcon') && ui.includes('export const EyeOffIcon'));
check('the toggle is out of the tab order, so Tab reaches submit',
  /aria-label=\{visible \? 'Hide password'[\s\S]{0,400}/.test(ui) && ui.includes('tabIndex={-1}'));
check('the toggle announces its state to a screen reader', ui.includes('aria-pressed={visible}'));
check('the field reserves room for the button', ui.includes('input pr-11'));

/* ── Every password field uses it ────────────────────────────────────── */
const PAGES = {
  'Login': '../src/pages/auth/Login.jsx',
  'Signup': '../src/pages/auth/Signup.jsx',
  'ResetPassword': '../src/pages/auth/ResetPassword.jsx',
  'Settings': '../src/pages/recruiter/Settings.jsx',
};

for (const [name, path] of Object.entries(PAGES)) {
  const src = read(path);
  const raw = (src.match(/type="password"/g) || []).length;
  const wrapped = (src.match(/<PasswordInput\b/g) || []).length;
  check(`${name}: no plain password inputs left`, raw === 0, `${raw} remaining`);
  check(`${name}: uses PasswordInput`, wrapped > 0, `${wrapped} field(s)`);
  check(`${name}: imports it`, /import \{[\s\S]*?PasswordInput[\s\S]*?\} from/.test(src));
}

/* ── Toasts on failure ──────────────────────────────────────────────── */
const signup = read('../src/pages/auth/Signup.jsx');
check('Signup toasts a server rejection (email already in use)',
  /catch \(err\)[\s\S]{0,400}toast\.error\(message\)/.test(signup));
check('Signup toasts a validation failure (passwords not matching)',
  /Object\.keys\(errors\)\.length[\s\S]{0,300}toast\.error\(/.test(signup));
check('Signup keeps the inline alert as well as the toast',
  signup.includes('setError(message)') && signup.includes('<Alert tone="error">'));
check('Signup focuses the first invalid field',
  signup.includes(".querySelector('.input-error')") && signup.includes('scrollIntoView'));
check('Signup hangs the ref on the form', /<form ref=\{formRef\}/.test(signup));

const login = read('../src/pages/auth/Login.jsx');
check('Login toasts a failure', /toast\.error\(message\)/.test(login));
// Licences replaced deactivation: an account without a running licence signs
// in read-only, so sign-in has no lockout branch left to show.
check('Login has no account lockout branch (read-only accounts still sign in)',
  !login.includes('ACCOUNT_INACTIVE') && !login.includes('setDeactivated'));

const reset = read('../src/pages/auth/ResetPassword.jsx');
check('ResetPassword toasts a mismatch', /toast\.error\(Object\.values\(errors\)\[0\]\)/.test(reset));
check('ResetPassword toasts success too', /toast\.success\(/.test(reset));

for (const [name, path] of Object.entries(PAGES)) {
  if (name === 'Settings') continue;
  // Matched on the module rather than on a literal '../lib/toast.jsx'. The
  // hard-coded depth broke the moment these pages moved into pages/auth/,
  // which told us nothing except how deep the file sits.
  check(`${name}: useToast is imported`, read(path).includes("lib/toast.jsx'"));
}

const pass = out.filter(l => l.startsWith('PASS')).length;
console.log(out.join('\n'));
console.log(`\n${pass}/${out.length} passed`);
process.exit(pass === out.length ? 0 : 1);
