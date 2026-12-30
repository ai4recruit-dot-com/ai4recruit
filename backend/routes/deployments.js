// Client domains - AI4RECRUIT on a client's own site under a path, e.g.
// https://www.example.com/campus-recruit. Two routers:
//
//   /api/admin/deployments    operator-only: list, create, edit, delete, check
//   /api/public/deployment    no auth: the config a page on the client's site
//                             loads before it renders, and its sitemap
//
// How it fits together: the client's edge proxies /campus-recruit/* to our
// frontend origin with the path kept. The app sees it is on a host that is not
// ours, asks GET /api/public/deployment?origin=&path= which deployment it is,
// mounts its router under the basePath and swaps in the client's branding.
// See docs/specs/client-domain-deployment.js.

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { requireAdmin } from '../middleware/auth.js';
import { asyncRoute, badRequest, requireEmail, requireString } from '../shared/validate.js';
import { env } from '../config/env.js';
import { runForDeployment } from '../data/tenant.js';
import { hiringStats } from '../domain/clientAdmin/hiring.js';
import { store } from '../data/store.js';
import {
  listDeployments, getDeployment, getDeploymentBySlug, createDeployment, updateDeployment,
  deleteDeployment, recordCheck, recordDownload, findLiveDeployment, publicView, adminView,
  upstreamOrigin, apiOrigin, STATUSES,
} from '../domain/deployments/deployments.js';
import { findBestMatch, normaliseOrigin } from '../domain/deployments/url.js';
import {
  LOGIN_ROLES, listLogins, createLogin, setPassword, removeLogin, removeAllLogins,
} from '../domain/deployments/clientLogins.js';
import { runConnectionCheck } from '../domain/deployments/check.js';
import { readRules, setupGuidePdf } from '../domain/deployments/setupGuide.js';
import { copyForDeployment, copyIfDue } from '../domain/deployments/copyData.js';
import { removeClientAi } from '../services/clientAi.js';
import { aiKeyLimiter, clientAi } from './clientAiHandlers.js';
import { buildClientPackage, codeInfo, folderName } from '../domain/clientEdition/package.js';
import { licencePeriod, issueLicence, signingConfigured } from '../domain/clientEdition/licenceKey.js';

/* ── Admin ────────────────────────────────────────────────────────────── */

const router = Router();
router.use(requireAdmin);

/** Settings the panel needs to write the setup snippets for a client's web team. */
async function setupInfo() {
  return {
    upstream: upstreamOrigin(), apiOrigin: apiOrigin(), statuses: STATUSES, clientDatabase: !!env.clientDatabaseUrl,
    licenceSigning: signingConfigured(), code: await codeInfo(),
  };
}

async function withOwner(d) {
  const owner = await store.getUser(d.ownerEmail).catch(() => null);
  return adminView(d, owner);
}

router.get('/', asyncRoute(async (req, res) => {
  const all = await listDeployments();
  const data = await Promise.all(all.map(withOwner));
  res.json({ data, setup: await setupInfo() });
}));

router.post('/', asyncRoute(async (req, res) => {
  const created = await createDeployment(req.body || {}, { by: req.admin?.email });
  console.log(`[deployments] ${req.admin?.email} added ${created.publicUrl} (${created.status})`);
  copyIfDue(created);
  res.status(201).json({ deployment: await withOwner(created), setup: await setupInfo() });
}));

router.get('/:id', asyncRoute(async (req, res) => {
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  res.json({ deployment: await withOwner(d), setup: await setupInfo() });
}));

/** How many students, assessments and so on this client has. Counts only. */
router.get('/:id/stats', asyncRoute(async (req, res) => {
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  if (!env.clientDatabaseUrl || !d.ownerEmail) return res.json({ stats: null });
  res.json({ stats: await runForDeployment(d, () => hiringStats(d.ownerEmail)) });
}));

router.patch('/:id', asyncRoute(async (req, res) => {
  if (!req.body || typeof req.body !== 'object') throw badRequest('Send the fields to change.');
  const updated = await updateDeployment(String(req.params.id), req.body, { by: req.admin?.email });
  if (!updated) return res.status(404).json({ error: 'No client domain with that id.' });
  copyIfDue(updated);
  res.json({ deployment: await withOwner(updated), setup: await setupInfo() });
}));

/* The logins for the client's own panels, in the client database. A password is
   never sent back or logged. */
const withDeployment = (handler) => asyncRoute(async (req, res) => {
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  return handler(req, res, d);
});
const readPassword = (req) => requireString(req.body?.password, 'Password', { min: 8, max: 200 });

router.get('/:id/logins', withDeployment(async (req, res, d) => {
  res.json({ logins: await listLogins(d) });
}));

/** Body: { role: 'admin' | 'recruiter', email, password, name? } */
router.post('/:id/logins', withDeployment(async (req, res, d) => {
  const role = req.body?.role;
  if (!LOGIN_ROLES.includes(role)) throw badRequest(`role must be one of: ${LOGIN_ROLES.join(', ')}`);
  const email = requireEmail(req.body?.email);
  const name = req.body?.name ? requireString(req.body.name, 'Name', { min: 2, max: 80 }) : null;
  const { deployment, login } = await createLogin(d, { role, email, name, password: readPassword(req) }, { by: req.admin?.email });
  console.log(`[deployments] ${req.admin?.email} created a ${role} login for ${d.publicUrl}`);
  res.status(201).json({ login, logins: await listLogins(d), deployment: await withOwner(deployment), setup: await setupInfo() });
}));

/** Body: { password } */
router.put('/:id/logins/:loginId', withDeployment(async (req, res, d) => {
  const [login] = await setPassword(d, l => l.id === req.params.loginId, readPassword(req));
  if (!login) return res.status(404).json({ error: 'That login no longer exists.' });
  console.log(`[deployments] ${req.admin?.email} set a new ${login.role} password for ${d.publicUrl}`);
  return res.json({ logins: await listLogins(d) });
}));

router.delete('/:id/logins/:loginId', withDeployment(async (req, res, d) => {
  if (!(await removeLogin(d, req.params.loginId))) return res.status(404).json({ error: 'That login no longer exists.' });
  console.log(`[deployments] ${req.admin?.email} removed a login from ${d.publicUrl}`);
  return res.json({ logins: await listLogins(d) });
}));

/* The client's own AI keys. Entered here while setting the client up, they are
   already there when its admin first opens AI usage. */
const forClient = (handler) => withDeployment((req, res, d) => handler(req, res, { deployment: d, by: env.brandName }));

router.get('/:id/ai', forClient(clientAi.view));
router.put('/:id/ai/key', aiKeyLimiter, forClient(clientAi.saveKey));
router.delete('/:id/ai/key/:provider', forClient(clientAi.removeKey));

/** Brings over what the account has on our own site. Also runs by itself once a day while live. */
router.post('/:id/copy-data', withDeployment(async (req, res, d) => {
  res.json({ deployment: await withOwner(await copyForDeployment(d, { by: req.admin?.email })) });
}));

/* Files to pass on to the client. */
function sendDownload(res, filename, type, body) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(body);
}

/**
 * How to put the site on their domain, for their web team, as a PDF.
 * Body: { rules } - the setup text per hosting, as the panel shows it.
 */
router.post('/:id/setup-guide', withDeployment(async (req, res, d) => {
  const pdf = await setupGuidePdf(d, { rules: readRules(req.body?.rules), upstream: upstreamOrigin(), apiOrigin: apiOrigin() });
  sendDownload(res, `${folderName(d.clientName)}-domain-setup.pdf`, 'application/pdf', pdf);
}));

/* The client's own copy of the site. Both need a licence that is running. */
router.post('/:id/code', withDeployment(async (req, res, d) => {
  const { filename, zip } = await buildClientPackage(d, await store.getUser(d.ownerEmail));
  const version = (await codeInfo())?.version || null;
  await recordDownload(d.id, 'codeDownload', req.admin?.email, { version });
  console.log(`[deployments] ${req.admin?.email} downloaded the code (${version}) for ${d.clientName}`);
  sendDownload(res, filename, 'application/zip', zip);
}));

router.post('/:id/licence-key', withDeployment(async (req, res, d) => {
  const period = licencePeriod(await store.getUser(d.ownerEmail));
  const { key, token } = issueLicence({ company: d.clientName, ...period });
  await recordDownload(d.id, 'licenceKeyDownload', req.admin?.email);
  console.log(`[deployments] ${req.admin?.email} downloaded a licence key for ${d.clientName}`);
  sendDownload(res, `${folderName(d.clientName)}-licence-key.txt`, 'text/plain; charset=utf-8', `LICENCE_KEY=${key}\nLICENCE_TOKEN=${token}\n`);
}));

router.delete('/:id', asyncRoute(async (req, res) => {
  const removed = await deleteDeployment(String(req.params.id));
  if (!removed) return res.status(404).json({ error: 'No client domain with that id.' });
  await removeAllLogins(removed).catch(err => console.error('[deployments] logins not removed:', err.message));
  await removeClientAi(removed).catch(err => console.error('[deployments] AI key not removed:', err.message));
  console.log(`[deployments] ${req.admin?.email} deleted ${removed.publicUrl}`);
  res.json({ deleted: true, id: removed.id });
}));

router.post('/:id/check', asyncRoute(async (req, res) => {
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  const result = await runConnectionCheck(d);
  const updated = await recordCheck(d.id, result);
  res.json({ check: result, deployment: await withOwner(updated || { ...d, lastCheck: result }) });
}));

export default router;

/* ── Public ───────────────────────────────────────────────────────────── */

export const publicDeploymentRouter = Router();

/**
 * True for a request carrying a valid admin session. Lets the panel's
 * "Preview" open a draft or paused deployment on our own host before it goes
 * live; everyone else only ever sees live ones.
 */
function isAdminRequest(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return false;
  try {
    const payload = jwt.verify(header.slice(7).trim(), env.jwtSecret);
    return payload?.role === 'admin';
  } catch {
    return false;
  }
}

/**
 * GET /api/public/deployment?origin=https://www.example.com&path=/campus-recruit/login
 *
 * The live deployment whose origin matches and whose basePath is the longest
 * prefix of the path. 404 when there is none.
 */
publicDeploymentRouter.get('/', asyncRoute(async (req, res) => {
  const origin = normaliseOrigin(req.query.origin);
  if (!origin) throw badRequest('origin must be a full origin such as https://www.example.com');
  const path = String(req.query.path || '/').slice(0, 2000);

  let match = null;
  const admin = isAdminRequest(req);
  if (admin) {
    // Drafts and paused ones too, read fresh rather than from the live cache.
    match = findBestMatch(await listDeployments(), origin, path);
  } else {
    match = await findLiveDeployment(origin, path);
  }

  res.setHeader('Cache-Control', admin ? 'private, no-store' : 'public, max-age=60');
  res.setHeader('Vary', 'Authorization');
  if (!match) {
    return res.status(404).json({ error: 'No client site is configured at this address.', code: 'NO_DEPLOYMENT' });
  }
  res.json({ deployment: publicView(match), preview: admin && match.status !== 'live' });
}));

const xml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** The pages of a deployment worth indexing. Everything else is private or a form. */
export function sitemapXml(d) {
  const lastmod = String(d.updatedAt || d.createdAt || new Date().toISOString()).slice(0, 10);
  const pages = [
    { loc: `${d.publicUrl}/`, changefreq: 'weekly', priority: '1.0' },
    { loc: `${d.publicUrl}/privacy`, changefreq: 'yearly', priority: '0.3' },
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map(p => `  <url><loc>${xml(p.loc)}</loc><lastmod>${lastmod}</lastmod><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`),
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * GET /api/public/deployment/:slug/sitemap.xml?origin=
 *
 * Reached through the client's own proxy rule (which names the slug), or
 * through our frontend host's rewrite of /<path>/sitemap.xml. With ?origin=,
 * a deployment on that origin whose path is /<slug> wins over the slug alone,
 * so two clients using the same path on different domains each get their own.
 */
publicDeploymentRouter.get('/:slug/sitemap.xml', asyncRoute(async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().slice(0, 80);
  const origin = normaliseOrigin(req.query.origin);

  let d = null;
  if (origin) {
    const candidate = await findLiveDeployment(origin, `/${slug}`);
    if (candidate && String(candidate.basePath).toLowerCase() === `/${slug}`) d = candidate;
  }
  if (!d) {
    const bySlug = await getDeploymentBySlug(slug);
    if (bySlug && bySlug.status === 'live' && (!origin || bySlug.origin === origin)) d = bySlug;
  }
  if (!d) {
    res.status(404).type('text/plain').send('No sitemap here.');
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(sitemapXml(d));
}));
