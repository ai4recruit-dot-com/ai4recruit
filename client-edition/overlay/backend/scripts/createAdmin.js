// Creates an admin login, or sets a new password for an existing one.
//
//   npm run create-admin -- you@company.com "a strong password" "Your Name"

import 'dotenv/config';

const [email, password, name] = process.argv.slice(2);
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '') || (password || '').length < 8) {
  console.error('Usage: npm run create-admin -- you@company.com "a strong password" "Your Name"\nThe password needs at least 8 characters.');
  process.exit(1);
}

try {
  const { assertEnv } = await import('../config/env.js');
  assertEnv();
  const { createLogin, setPassword } = await import('../domain/team/logins.js');
  const { norm } = await import('../data/store.js');
  const existing = await setPassword(l => l.role === 'admin' && l.email === norm(email), password);
  if (existing.length) console.log(`New password set for the admin ${email}.`);
  else {
    await createLogin({ role: 'admin', email, password, name });
    console.log(`Admin ${email} created. Sign in at /admin/login on your website.`);
  }
  process.exit(0);
} catch (err) {
  console.error(`Could not create the admin: ${err.message}`);
  process.exit(1);
}
