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
  deleteDeployment, recordCheck, findLiveDeployment, publicView, adminView,
  upstreamOrigin, apiOrigin, STATUSES,
} from '../domain/deployments/deployments.js';
import { findBestMatch, normaliseOrigin } from '../domain/deployments/url.js';
import { setClientLogin } from '../domain/deployments/adminAccount.js';
import { runConnectionCheck } from '../domain/deployments/check.js';

/* ── Admin ────────────────────────────────────────────────────────────── */

const router = Router();
router.use(requireAdmin);

/** Settings the panel needs to write the setup snippets for a client's web team. */
function setupInfo() {
  return {
    upstream: upstreamOrigin(), apiOrigin: apiOrigin(), statuses: STATUSES, clientDatabase: !!env.clientDatabaseUrl,
  };
}

async function withOwner(d) {
  const owner = await store.getUser(d.ownerEmail).catch(() => null);
  return adminView(d, owner);
}

router.get('/', asyncRoute(async (req, res) => {
  const all = await listDeployments();
  const data = await Promise.all(all.map(withOwner));
  res.json({ data, setup: setupInfo() });
}));

router.post('/', asyncRoute(async (req, res) => {
  const created = await createDeployment(req.body || {}, { by: req.admin?.email });
  console.log(`[deployments] ${req.admin?.email} added ${created.publicUrl} (${created.status})`);
  res.status(201).json({ deployment: await withOwner(created), setup: setupInfo() });
}));

router.get('/:id', asyncRoute(async (req, res) => {
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  res.json({ deployment: await withOwner(d), setup: setupInfo() });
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
  res.json({ deployment: await withOwner(updated), setup: setupInfo() });
}));

/**
 * The email and password this client's admin signs in with. Creates the
 * account, or sets a new password on the one already linked.
 * Body: { email, password, name? }. The password is never sent back or logged.
 */
router.put('/:id/login', asyncRoute(async (req, res) => {
  const email = requireEmail(req.body?.email);
  const password = requireString(req.body?.password, 'Password', { min: 8, max: 200 });
  const name = req.body?.name ? requireString(req.body.name, 'Name', { min: 2, max: 80 }) : null;
  const d = await getDeployment(String(req.params.id));
  if (!d) return res.status(404).json({ error: 'No client domain with that id.' });
  const { deployment, created } = await setClientLogin(d, { email, password, name }, { by: req.admin?.email });
  if (!deployment) return res.status(404).json({ error: 'No client domain with that id.' });
  console.log(`[deployments] ${req.admin?.email} ${created ? 'created the login' : 'set a new password'} for ${d.publicUrl}`);
  res.json({ created, deployment: await withOwner(deployment), setup: setupInfo() });
}));

router.delete('/:id', asyncRoute(async (req, res) => {
  const removed = await deleteDeployment(String(req.params.id));
  if (!removed) return res.status(404).json({ error: 'No client domain with that id.' });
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
