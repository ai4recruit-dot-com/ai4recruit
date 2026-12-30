// Client domains: AI4RECRUIT served on a client's own site under a path, set
// up once from the admin panel rather than by a rebuild per client.
//
// Storage follows the rest of data/store.js - one JSON document per record
// plus an index set - with two claim keys that keep addresses unique without
// a lock:
//
//   deployment:<id>                    the record
//   deployments_index                  set of every id
//   deployment-url:<origin><basePath>  -> id   (one deployment per address)
//   deployment-slug:<slug>             -> id   (slugs are unique)
//
// Live deployments are also held in memory. The CORS check, the public config
// endpoint and the emailed-link helper all read that copy, so a page load on a
// client's site costs no database round trip. It is refreshed on every
// create/patch/delete and at least once a minute.

import crypto from 'crypto';
import { redis, store, norm, withLock } from '../../data/store.js';
import { reportBackgroundError } from '../../data/outage.js';
import { env, allowedOrigins, primaryFrontendUrl } from '../../config/env.js';
import { currentDeployment, siteUrl } from '../../data/tenant.js';
import { HttpError, badRequest } from '../../shared/validate.js';
import { licenceState } from '../licence/licence.js';
import {
  DeploymentUrlError, normalisePublicUrl, slugFromUrl, sectionNameFrom,
  findBestMatch, normaliseOrigin, normaliseHexColor, hostsOf,
} from './url.js';

export const STATUSES = ['draft', 'live', 'paused'];

const INDEX = 'deployments_index';
const docKey = (id) => `deployment:${id}`;
const urlKey = (origin, basePath) => `deployment-url:${origin}${basePath}`;
const slugKey = (slug) => `deployment-slug:${slug}`;

const LIMITS = {
  clientName: 80,
  brandName: 80,
  logoUrl: 500,
  seoTitle: 120,
  seoDescription: 300,
  headline: 140,
  intro: 1200,
  notes: 2000,
};

/** Hosts a client address can never be: ours. */
function ownHosts() {
  return [...hostsOf(allowedOrigins), ...hostsOf([env.publicApiUrl, process.env.DEPLOYMENT_UPSTREAM_URL])];
}

/**
 * Where the client's proxy sends traffic: our frontend origin. The path is
 * kept, so https://www.example.com/campus-recruit/x is fetched from
 * <upstream>/campus-recruit/x.
 */
export function upstreamOrigin() {
  const configured = String(process.env.DEPLOYMENT_UPSTREAM_URL || '').trim();
  const value = configured || primaryFrontendUrl;
  try {
    return new URL(value).origin;
  } catch {
    return value.replace(/\/$/, '');
  }
}

/** The API's public origin, for the sitemap rule in the setup snippets. */
export function apiOrigin() {
  const value = String(env.publicApiUrl || '').trim();
  try {
    return value ? new URL(value).origin : '';
  } catch {
    return '';
  }
}

/* ── Validation ───────────────────────────────────────────────────────── */

function text(value, field, max) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be text`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw badRequest(`${field} must be ${max} characters or fewer`);
  return trimmed;
}

function httpsUrl(value, field) {
  const raw = text(value, field, LIMITS.logoUrl);
  if (raw === undefined || raw === null) return raw;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest(`${field} must be a full https:// address`);
  }
  if (url.protocol !== 'https:') {
    throw badRequest(`${field} must start with https:// - an http image is blocked on an https page`);
  }
  return url.toString();
}

function color(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const hex = normaliseHexColor(value);
  if (!hex) throw badRequest(`${field} must be a hex colour such as #1F3AE0`);
  return hex;
}

function address(value) {
  try {
    return normalisePublicUrl(value, { extraOwnHosts: ownHosts() });
  } catch (err) {
    if (err instanceof DeploymentUrlError) throw badRequest(err.message, { code: 'BAD_URL' });
    throw err;
  }
}

async function ownerFrom(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw badRequest('Pick the customer account this client domain belongs to.');
  }
  const email = norm(value);
  const user = await store.getUser(email);
  if (!user) {
    throw badRequest('No customer account uses that email. The client\'s recruiter must have an account first.', { code: 'NO_SUCH_ACCOUNT' });
  }
  return email;
}

/** Merges the nested parts the operator sent onto what is already stored. */
function mergeSection(current = {}, incoming, shape) {
  if (incoming === undefined) return current;
  if (incoming === null) return Object.fromEntries(Object.keys(shape).map(k => [k, null]));
  if (typeof incoming !== 'object' || Array.isArray(incoming)) throw badRequest('Send the section as an object');
  const next = { ...current };
  for (const [key, clean] of Object.entries(shape)) {
    const value = clean(incoming[key]);
    if (value !== undefined) next[key] = value;
  }
  return next;
}

const BRAND_SHAPE = {
  name: v => text(v, 'Brand name', LIMITS.brandName),
  logoUrl: v => httpsUrl(v, 'Logo URL'),
  faviconUrl: v => httpsUrl(v, 'Tab icon URL'),
  primaryColor: v => color(v, 'Primary colour'),
};
const SEO_SHAPE = {
  title: v => text(v, 'SEO title', LIMITS.seoTitle),
  description: v => text(v, 'SEO description', LIMITS.seoDescription),
};
const LANDING_SHAPE = {
  headline: v => text(v, 'Headline', LIMITS.headline),
  intro: v => text(v, 'Intro', LIMITS.intro),
};

/* ── Views ────────────────────────────────────────────────────────────── */

/**
 * What a visitor's browser receives. Never the owner's email, the operator's
 * notes or who created it - this is served without authentication.
 */
export function publicView(d) {
  if (!d) return null;
  const brandName = d.brand?.name || d.clientName;
  return {
    id: d.id,
    slug: d.slug,
    status: d.status,
    clientName: d.clientName,
    publicUrl: d.publicUrl,
    origin: d.origin,
    basePath: d.basePath,
    sectionName: sectionNameFrom(d.basePath, 'Careers'),
    brand: {
      name: brandName,
      logoUrl: d.brand?.logoUrl || null,
      faviconUrl: d.brand?.faviconUrl || null,
      primaryColor: d.brand?.primaryColor || null,
    },
    seo: {
      title: d.seo?.title || null,
      description: d.seo?.description || null,
    },
    landing: {
      headline: d.landing?.headline || null,
      intro: d.landing?.intro || null,
    },
    updatedAt: d.updatedAt,
  };
}

/** Where the linked account's licence stands, for the setup guide. */
function ownerLicence(owner) {
  const { kind, active, reason, endsAt } = licenceState(owner);
  return { kind, active, reason, endsAt };
}

/** The operator's view: everything. */
export function adminView(d, owner) {
  if (!d) return null;
  return {
    ...d,
    sectionName: sectionNameFrom(d.basePath, 'Careers'),
    sitemapUrl: `${d.publicUrl}/sitemap.xml`,
    owner: owner
      ? { email: owner.email, name: owner.name || null, company: owner.companyName || owner.company || null, licence: ownerLicence(owner) }
      : { email: d.ownerEmail, name: null, company: null, missing: !!d.ownerEmail },
  };
}

/* ── Reads ────────────────────────────────────────────────────────────── */

export async function getDeployment(id) {
  if (!id || typeof id !== 'string') return null;
  return redis.get(docKey(id));
}

export async function getDeploymentBySlug(slug) {
  if (!slug || typeof slug !== 'string') return null;
  const id = await redis.get(slugKey(slug.toLowerCase()));
  return id ? getDeployment(String(id)) : null;
}

export async function listDeployments() {
  const ids = await redis.smembers(INDEX);
  if (!ids?.length) return [];
  const docs = await redis.mget(...ids.map(docKey));
  return docs.filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/* ── Writes ───────────────────────────────────────────────────────────── */

/** Live means students start using it, so there has to be somewhere to keep their data. */
function requireClientDatabase(status) {
  if (status === 'live' && !env.clientDatabaseUrl) {
    throw new HttpError(409, 'The client database is not connected. Set CLIENT_DATABASE_URL and CLIENT_DIRECT_URL on the API server, redeploy it, then set this live.', { code: 'NO_CLIENT_DATABASE' });
  }
}

/** Claims the first free slug: "campus-recruit", then "campus-recruit-2", ... */
async function claimSlug(base, id) {
  for (let n = 1; n <= 50; n += 1) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    // eslint-disable-next-line no-await-in-loop
    const ok = await redis.set(slugKey(candidate), id, { nx: true });
    if (ok) return candidate;
    // eslint-disable-next-line no-await-in-loop
    const holder = await redis.get(slugKey(candidate));
    if (String(holder) === id) return candidate;
  }
  return `${base}-${id.slice(0, 8)}`;
}

/** Runs `fn` holding this deployment's document lock (the store's own lock). */
function withDeploymentLock(id, fn) {
  return withLock(docKey(id), fn);
}

export async function createDeployment(body = {}, { by } = {}) {
  const where = address(body.publicUrl);
  const clientName = text(body.clientName, 'Client name', LIMITS.clientName);
  if (!clientName || clientName.length < 2) throw badRequest('Enter the client\'s name, e.g. Example Ltd');
  // May be left out: the super admin then creates the login on the next screen.
  const ownerEmail = body.ownerEmail ? await ownerFrom(body.ownerEmail) : null;

  const status = body.status === undefined ? 'draft' : body.status;
  if (!STATUSES.includes(status)) throw badRequest(`Status must be one of: ${STATUSES.join(', ')}`);

  requireClientDatabase(status);

  const brand = mergeSection({ name: null, logoUrl: null, faviconUrl: null, primaryColor: null }, body.brand, BRAND_SHAPE);
  const seo = mergeSection({ title: null, description: null }, body.seo, SEO_SHAPE);
  const landing = mergeSection({ headline: null, intro: null }, body.landing, LANDING_SHAPE);
  const notes = text(body.notes, 'Notes', LIMITS.notes) ?? null;

  const id = crypto.randomUUID();
  const claimed = await redis.set(urlKey(where.origin, where.basePath), id, { nx: true });
  if (!claimed) {
    throw new HttpError(409, `A client domain for ${where.publicUrl} already exists.`, { code: 'DUPLICATE' });
  }

  try {
    const slug = await claimSlug(slugFromUrl(where), id);
    const now = new Date().toISOString();
    const record = {
      id,
      slug,
      clientName,
      publicUrl: where.publicUrl,
      origin: where.origin,
      basePath: where.basePath,
      ownerEmail,
      brand,
      seo,
      landing,
      notes,
      status,
      lastCheck: null,
      dataCopy: null,
      createdAt: now,
      updatedAt: now,
      createdBy: by || null,
      updatedBy: by || null,
      statusChangedAt: now,
      statusChangedBy: by || null,
    };
    await redis.set(docKey(id), record);
    await redis.sadd(INDEX, id);
    await refreshLiveCache().catch(() => {});
    return record;
  } catch (err) {
    await redis.del(urlKey(where.origin, where.basePath)).catch(() => {});
    throw err;
  }
}

export async function updateDeployment(id, body = {}, { by } = {}) {
  const updated = await withDeploymentLock(id, async () => {
    const current = await getDeployment(id);
    if (!current) return null;
    const next = { ...current };

    if (body.publicUrl !== undefined) {
      const where = address(body.publicUrl);
      const moved = where.origin !== current.origin || where.basePath !== current.basePath;
      if (moved) {
        const claimed = await redis.set(urlKey(where.origin, where.basePath), id, { nx: true });
        if (!claimed) {
          const holder = await redis.get(urlKey(where.origin, where.basePath));
          if (String(holder) !== id) {
            throw new HttpError(409, `A client domain for ${where.publicUrl} already exists.`, { code: 'DUPLICATE' });
          }
        }
        await redis.del(urlKey(current.origin, current.basePath));
        const slug = await claimSlug(slugFromUrl(where), id);
        if (slug !== current.slug) await redis.del(slugKey(current.slug));
        Object.assign(next, { publicUrl: where.publicUrl, origin: where.origin, basePath: where.basePath, slug });
        // The last check was of the old address.
        next.lastCheck = null;
      }
    }

    if (body.clientName !== undefined) {
      const clientName = text(body.clientName, 'Client name', LIMITS.clientName);
      if (!clientName || clientName.length < 2) throw badRequest('Enter the client\'s name, e.g. Example Ltd');
      next.clientName = clientName;
    }
    if (body.ownerEmail !== undefined && (body.ownerEmail || current.ownerEmail)) next.ownerEmail = await ownerFrom(body.ownerEmail);
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) throw badRequest(`Status must be one of: ${STATUSES.join(', ')}`);
      if (body.status !== current.status) {
        requireClientDatabase(body.status);
        next.status = body.status;
        next.statusChangedAt = new Date().toISOString();
        next.statusChangedBy = by || null;
      }
    }
    next.brand = mergeSection(current.brand, body.brand, BRAND_SHAPE);
    next.seo = mergeSection(current.seo, body.seo, SEO_SHAPE);
    next.landing = mergeSection(current.landing, body.landing, LANDING_SHAPE);
    if (body.notes !== undefined) next.notes = text(body.notes, 'Notes', LIMITS.notes) ?? null;
    // Their own changes to the code they were given: from then on no newer code (domain/clientEdition).
    if (body.codeChanged !== undefined && !!body.codeChanged !== !!current.codeChanged) {
      next.codeChanged = body.codeChanged ? { at: new Date().toISOString(), by: by || null } : null;
    }

    next.updatedAt = new Date().toISOString();
    next.updatedBy = by || null;
    await redis.set(docKey(id), next);
    return next;
  });
  if (updated) await refreshLiveCache().catch(() => {});
  return updated;
}

/** Stores the result of a connection check without touching anything else. */
export const recordCheck = (id, lastCheck) => record(id, { lastCheck });

/** Notes who last downloaded this client's code or licence key, and when. For the code, also which version. */
export const recordDownload = (id, kind, by, details = {}) => record(id, { [kind]: { at: new Date().toISOString(), by, ...details } });

/** Notes when the client's earlier data was copied to its address, and how much (copyData.js). */
export const recordDataCopy = (id, dataCopy) => record(id, { dataCopy });

async function record(id, fields) {
  const updated = await withDeploymentLock(id, async () => {
    const current = await getDeployment(id);
    if (!current) return null;
    const next = { ...current, ...fields };
    await redis.set(docKey(id), next);
    return next;
  });
  return updated;
}

export async function deleteDeployment(id) {
  const removed = await withDeploymentLock(id, async () => {
    const current = await getDeployment(id);
    if (!current) return null;
    await redis.del(docKey(id));
    await redis.srem(INDEX, id);
    const urlHolder = await redis.get(urlKey(current.origin, current.basePath));
    if (String(urlHolder) === id) await redis.del(urlKey(current.origin, current.basePath));
    const slugHolder = await redis.get(slugKey(current.slug));
    if (String(slugHolder) === id) await redis.del(slugKey(current.slug));
    return current;
  });
  if (removed) await refreshLiveCache().catch(() => {});
  return removed;
}

/* ── The live cache ───────────────────────────────────────────────────── */

const REFRESH_MS = 60_000;
const live = { list: [], origins: new Set(), at: 0, pending: null, timer: null };

/** Reloads every live deployment into memory. Concurrent callers share one read. */
export function refreshLiveCache() {
  if (live.pending) return live.pending;
  live.pending = (async () => {
    try {
      const all = await listDeployments();
      const list = all.filter(d => d.status === 'live');
      live.list = list;
      live.origins = new Set(list.map(d => d.origin));
      live.at = Date.now();
      return list;
    } finally {
      live.pending = null;
    }
  })();
  return live.pending;
}

/** The cached list, reloaded first when it is older than a minute. */
async function freshLive() {
  if (!live.at || Date.now() - live.at > REFRESH_MS) {
    try {
      await refreshLiveCache();
    } catch (err) {
      // A database blip keeps the last good copy rather than shutting every
      // client site out at once.
      reportBackgroundError('[deployments] refresh failed', err);
    }
  }
  return live.list;
}

/** Keeps the cache warm. Started by server.js; the timer never holds the process open. */
export function startDeploymentCache() {
  if (live.timer) return;
  refreshLiveCache().catch(err => reportBackgroundError('[deployments] initial load failed', err));
  live.timer = setInterval(() => {
    refreshLiveCache().catch(err => reportBackgroundError('[deployments] refresh failed', err));
  }, REFRESH_MS);
  live.timer.unref?.();
}

export function stopDeploymentCache() {
  if (live.timer) clearInterval(live.timer);
  live.timer = null;
}

/**
 * True when `origin` belongs to a live client domain - the CORS allowlist
 * extension. A stale cache is refreshed first, at most once a minute, so an
 * unknown origin cannot make every request read the database.
 */
export async function isLiveDeploymentOrigin(origin) {
  const wanted = normaliseOrigin(origin);
  if (!wanted) return false;
  if (live.origins.has(wanted)) return true;
  await freshLive();
  return live.origins.has(wanted);
}

/** The live deployment serving a page, by origin and the longest matching basePath. */
export async function findLiveDeployment(origin, pathname) {
  return findBestMatch(await freshLive(), origin, pathname);
}

/**
 * Where links for candidates should point: the client's address for work done
 * there, our own site otherwise.
 *
 * It follows where the work was done, not whose account it is. An assessment
 * made on our own site is in the main database, and a client's address reads
 * the client one, so a link there would not find it.
 */
export const frontendUrlFor = () => siteUrl();

/** True when frontendUrlFor() points somewhere other than our own site. */
export const hasLiveDeployment = () => !!currentDeployment();
