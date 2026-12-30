/*
 * The code ZIP a client can get: what is in it, what must never be, and the
 * licence key inside.
 *
 *   npm run test:client-edition
 *
 * No network and no database. It also builds the ZIP again from what is staged
 * in git, to see that the one in the repo is in step with the app.
 */
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';

const pair = crypto.generateKeyPairSync('ed25519');
process.env.LICENCE_SIGNING_KEY = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.TEST_ONLY_SECRET = 'a-secret-that-may-not-leak';

const { buildClientPackage, assertClean, codeInfo, folderName } = await import('../domain/clientEdition/package.js');
const { licencePeriod, issueLicence } = await import('../domain/clientEdition/licenceKey.js');
const { fetchImage, imageType, isPublicAddress } = await import('../domain/clientEdition/fetchImage.js');
const { codeStanding, isNewer } = await import('../../frontend/src/lib/codeVersions.js');

// Runs next to the other checks: it takes a few seconds.
const rebuild = new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../client-edition/build.mjs', import.meta.url)), '--staged', '--check']);
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  child.on('close', code => resolve({ code, output: output.trim() }));
});

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });
const refusal = async (fn) => { try { await fn(); return null; } catch (err) { return err; } };

const DAY = 24 * 60 * 60 * 1000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const licensed = (from, to, status = 'active') => ({ email: 'hr@client.example', licence: { startsAt: at(from), endsAt: at(to), status } });
const deployment = {
  id: 'd1', clientName: 'Größe & Co | Ltd', basePath: '/campus-recruit', publicUrl: 'https://www.client.example/campus-recruit',
  origin: 'https://www.client.example', brand: { name: 'Größe & Co', primaryColor: '#0B7A4B' }, notes: 'internal note 4711',
  ownerEmail: 'hr@client.example',
};

/* ── The files ───────────────────────────────────────────────────────── */
const { filename, zip } = await buildClientPackage(deployment, licensed(-1, 364));
const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(zip))).map(([k, v]) => [k, strFromU8(v)]));
const names = Object.keys(files);
const root = `${folderName(deployment.clientName)}/`;
check('one folder with a safe name', filename === 'gro-e-co-ltd-recruitment.zip' && names.every(n => n.startsWith(root)), filename);
check('README, licence, brand and both .env.example files are there', ['README.md', 'LICENSE.txt', 'brand.config.json', 'package.json',
  'backend/.env.example', 'frontend/.env.example', 'backend/server.js', 'frontend/src/main.jsx'].every(n => files[root + n]));
check('no .env and no .git', !names.some(n => /(^|\/)(\.env|\.git)$/.test(n)));
const all = Object.values(files).join('\n');
check('nothing about our own set-up', !/super.?admin|client.?domain|CLIENT_DATABASE_URL|X-Client-Domain|ai4sees|onrender\.com|internal note 4711/i.test(all),
  /super.?admin|client.?domain|CLIENT_DATABASE_URL|X-Client-Domain|ai4sees|onrender\.com|internal note 4711/i.exec(all)?.[0]);
const ours = names.filter(n => /ai4recruit/i.test(files[n])).map(n => n.slice(root.length)).sort();
check('our name only where it belongs', ours.join() === 'LICENSE.txt,README.md,backend/config/vendor.js,frontend/src/config/vendor.js', ours.join());
const scripts = Object.keys(JSON.parse(files[`${root}backend/package.json`]).scripts).join();
check('no test or seed scripts', scripts === 'start,dev,create-admin,db:backup,db:restore', scripts);
const brand = JSON.parse(files[`${root}brand.config.json`]);
check('the brand is filled in', brand.name === 'Größe & Co' && brand.primaryColor === '#0B7A4B' && brand.sectionName === 'Campus Recruit', JSON.stringify(brand));
check('every place is filled in', !/__(CLIENT_NAME|LICENCE_\w+)__/.test(all));

check('the setup guide in pictures is in it', files[`${root}SETUP-GUIDE.pdf`]?.startsWith('%PDF'));
check('the Help chat is in it, on the pages and in the API', ['frontend/src/components/support/SupportWidget.jsx', 'backend/domain/support/siteAssistant.js', 'backend/routes/support.js'].every(n => files[root + n])
  && ['pages/public/Home.jsx', 'pages/auth/Login.jsx', 'components/recruiter/AppShell.jsx'].every(n => /<SupportWidget/.test(files[`${root}frontend/src/${n}`] || '')));

/* ── Versions ────────────────────────────────────────────────────────── */
const info = await codeInfo();
check('the newest version is known, with what each one brought', /^\d{4}\.\d{2}\.\d{2}(-\d+)?$/.test(info?.version) && info.changes.length && info.changes.every(c => c.version && c.text), JSON.stringify(info)?.slice(0, 120));
check('the ZIP names the same version', JSON.parse(files[`${root}code-version.json`]).version === info.version);
check('newer and older versions are told apart', isNewer('2026.12.30-2', '2026.12.30') && isNewer('2027.01.02', '2026.12.30-3') && isNewer('2026.12.30-10', '2026.12.30-9')
  && !isNewer('2026.12.30', '2026.12.30') && !isNewer('2026.12.29', '2026.12.30'));
const code = { version: '2027.01.05', changes: [{ version: '2027.01.05', text: 'new' }, { version: '2026.12.30', text: 'old' }] };
const standing = (d) => { const s = codeStanding(code, d); return `${s.state}:${s.news.join('+')}`; };
check('the panel says what a client is missing', standing({}) === 'none:' && standing({ codeDownload: { version: '2027.01.05' } }) === 'current:'
  && standing({ codeDownload: { version: '2026.12.30' } }) === 'older:new' && standing({ codeDownload: { at: 'x' } }) === 'older:new+old'
  && standing({ codeDownload: { version: '2026.12.30' }, codeChanged: { at: 'x' } }) === 'changed:new',
[{}, { codeDownload: { version: '2026.12.30' }, codeChanged: { at: 'x' } }].map(standing).join(' | '));
const refused = await refusal(() => buildClientPackage({ ...deployment, codeChanged: { at: at(-1) } }, licensed(-1, 364)));
check('a client that changed the code gets no newer code', refused?.status === 409 && refused.details?.code === 'CODE_CHANGED', refused?.message);
const step = await rebuild;
check('the ZIP is in step with the app', step.code === 0, step.output);

/* ── The licence key ─────────────────────────────────────────────────── */
const key = /^LICENCE_KEY=(\S+)$/m.exec(files[`${root}backend/.env.example`])?.[1];
const token = /^LICENCE_TOKEN=(\S+)$/m.exec(files[`${root}backend/.env.example`])?.[1];
const [body, signature] = token.split('.');
check('the key is 32 random-looking characters', /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(key), key);
const period = { company: 'A', startsAt: at(0), endsAt: at(9) };
check('same dates, same key; other dates or company, another key', issueLicence(period).key === issueLicence(period).key
  && issueLicence(period).key !== issueLicence({ ...period, endsAt: at(10) }).key && issueLicence(period).key !== issueLicence({ ...period, company: 'B' }).key);
check('the token names its key without showing it', JSON.parse(Buffer.from(body, 'base64url')).keyHash
  === crypto.createHash('sha256').update(key.replace(/-/g, '')).digest('hex'));
check('the token is signed by us', crypto.verify(null, Buffer.from(body), pair.publicKey, Buffer.from(signature, 'base64url')));
check('and carries the client and the end date', (() => {
  const l = JSON.parse(Buffer.from(body, 'base64url'));
  return l.company === deployment.clientName && Math.abs(Date.parse(l.endsAt) - Date.now() - 364 * DAY) < 60_000;
})());
for (const [label, owner] of [
  ['no account', null], ['an account without dates', { email: 'x' }], ['an ended licence', licensed(-30, -1)], ['a paused licence', licensed(-1, 30, 'suspended')],
]) check(`${label} gets nothing`, (await refusal(() => buildClientPackage(deployment, owner)))?.status === 409);
check('a running licence is accepted', licencePeriod(licensed(-1, 30)).endsAt);
const saved = process.env.LICENCE_SIGNING_KEY;
process.env.LICENCE_SIGNING_KEY = '';
check('without a signing key it says so', (await refusal(() => issueLicence({})))?.details?.code === 'NO_SIGNING_KEY');
process.env.LICENCE_SIGNING_KEY = saved;

/* ── The last check before sending ───────────────────────────────────── */
const enc = (s) => new TextEncoder().encode(s);
const quiet = console.error;
console.error = () => {};
for (const [label, bad] of [
  ['a secret', { 'a.js': enc('x a-secret-that-may-not-leak x') }], ['a .env', { 'backend/.env': enc('A=1') }],
  ['a private key', { 'a.txt': enc('-----BEGIN PRIVATE KEY-----') }], ['an unfilled place', { 'README.md': enc('__CLIENT_NAME__') }],
]) check(`${label} stops the download`, (await refusal(() => assertClean(bad)))?.details?.code === 'UNSAFE_PACKAGE');
console.error = quiet;

/* ── The logo ────────────────────────────────────────────────────────── */
const inside = ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:7f00:1::'];
check('addresses inside a network are refused', !inside.some(isPublicAddress), inside.filter(isPublicAddress).join());
check('public addresses are accepted', ['8.8.8.8', '2606:4700::1111'].every(isPublicAddress));
const warn = console.warn;
console.warn = () => {};
check('no logo from this server or over http', !(await fetchImage('https://127.0.0.1/x.png')) && !(await fetchImage('https://localhost/x.png'))
  && !(await fetchImage('http://example.com/x.png')) && !(await fetchImage('https://[::1]/x.png')));
console.warn = warn;
check('only images count as images', imageType(Buffer.from('89504e470d0a1a0a00000000', 'hex')) === 'png' && imageType(Buffer.from('<svg xmlns="x"><path/></svg>')) === 'svg'
  && imageType(Buffer.from('<svg><script>1</script></svg>')) === null && imageType(Buffer.from('<html></html>')) === null);

const failed = results.filter(r => !r.pass);
for (const r of results) console.log(`${r.pass ? '  ok  ' : ' FAIL '} ${r.label}${r.pass || !r.detail ? '' : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
