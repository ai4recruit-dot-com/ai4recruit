// Takes the screens for SETUP-GUIDE.pdf from a running copy of the client version.
//
//   1. Unpack a ZIP made for "Example Company", set it up and start it (npm run dev).
//   2. node <browser tool>/browser.mjs http://localhost:3000 --script client-edition/guide/screens.mjs
//      GUIDE_PART=ended takes only the read-only screen, once an ended licence is installed.
//
// Settings: GUIDE_PICTURES (folder to write to), GUIDE_ADMIN and GUIDE_PASSWORD (the demo admin).

const SITE = process.env.GUIDE_SITE || 'http://localhost:3000';
const OUT = process.env.GUIDE_PICTURES;
const ADMIN = process.env.GUIDE_ADMIN || 'admin@example.com';
const PASSWORD = process.env.GUIDE_PASSWORD;
const RECRUITER = 'recruiter@example.com';

export default async function run(page) {
  const log = [];
  page.on('console', m => { if (m.type() === 'error') log.push(`console: ${m.text()}`); });
  page.on('pageerror', e => log.push(`error: ${e.message}`));
  page.on('response', r => { if (r.status() >= 400) log.push(`${r.status()} ${r.url()}`); });
  await page.setViewportSize({ width: 1200, height: 760 });

  const open = async (path, text) => {
    await page.goto(SITE + path);
    await page.getByText(text).first().waitFor({ timeout: 20_000 }).catch(() => log.push(`${path}: "${text}" not found`));
    await page.waitForFunction(() => !document.querySelector('.skeleton, .animate-spin'), null, { timeout: 20_000 })
      .catch(() => log.push(`${path}: still loading`));
    await page.waitForTimeout(400);
  };
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  const signIn = async (path, email, password) => {
    await page.goto(SITE + path);
    await page.locator('input[type=email]').fill(email);
    await page.locator('input[type=password]').first().fill(password);
  };
  const submit = async () => {
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(u => !u.pathname.includes('login'), { timeout: 30_000 });
  };

  if (process.env.GUIDE_PART === 'ended') {
    await signIn('/login', RECRUITER, PASSWORD);
    await submit();
    await open('/recruiter', 'read-only');
    await shot('read-only');
    await signIn('/admin/login', ADMIN, PASSWORD);
    await submit();
    await open('/admin/licence', 'Read-only');
    await shot('licence-ended');
    return log;
  }

  await open('/', 'Example Company');
  await shot('home');
  await page.getByRole('button', { name: /help/i }).first().click();
  await page.waitForTimeout(700);
  const ask = page.locator('[role=dialog] textarea, [role=dialog] input[type=text], [role=dialog] input:not([type])').first();
  await ask.fill('Which code do I need to sign in?').catch(() => log.push('help: no input'));
  await ask.press('Enter').catch(() => {});
  await page.waitForTimeout(2500);
  await shot('help');

  await signIn('/admin/login', ADMIN, PASSWORD);
  await page.screenshot({ path: `${OUT}/admin-login.png`, clip: { x: 260, y: 140, width: 680, height: 470 } });
  await submit();
  await open('/admin', 'Overview');
  await shot('admin-overview');

  await open('/admin/team', 'Add a login');
  if (!(await page.getByText(RECRUITER).count())) {
    await page.locator('form select').selectOption('recruiter');
    await page.getByLabel('Name').fill('Rohan Das');
    await page.getByLabel('Email').fill(RECRUITER);
    await page.locator('form input[type=password]').fill(PASSWORD);
    await shot('team');
    await page.getByRole('button', { name: 'Create login' }).click();
    await page.getByText(RECRUITER, { exact: true }).first().waitFor({ timeout: 20_000 });
  }

  for (const [path, text, name] of [
    ['/admin/licence', 'Install a new licence', 'licence'],
    ['/admin/support', 'Support', 'support'], ['/admin/ai', 'AI usage', 'ai'],
    ['/admin/privacy', 'Privacy', 'privacy'], ['/admin/candidates', 'Candidates', 'candidates'],
  ]) {
    await open(path, text);
    await shot(name);
  }

  await signIn('/login', RECRUITER, PASSWORD);
  await submit();
  for (const [path, text, name] of [
    ['/recruiter', 'Assessments', 'recruiter'], ['/recruiter/licence', 'Licence period', 'recruiter-licence'],
    ['/recruiter/privacy', 'Privacy', 'recruiter-privacy'],
  ]) {
    await open(path, text);
    await shot(name);
  }
  return log;
}
