// Client domains: this app running on a client's own site under a path, e.g.
// https://www.example.com/campus-recruit, proxied by the client's edge to us.
//
// Before the first render, main.jsx calls initDeployment(). On one of our own
// hosts that returns at once and nothing changes. On any other host it asks
// the API which client domain this is, then:
//   - the router's basename becomes that deployment's basePath,
//   - brand.name / logo / colour become the client's,
//   - canonical and share URLs point at the client's address (lib/seo.js),
//   - "/" shows the client's careers page instead of our marketing page.
//
// For testing, ?deployment=<publicUrl> on one of our own hosts forces the same
// mode for the rest of the browser tab (kept in sessionStorage); an admin
// session can preview a draft that way. ?deployment=off ends it.

import api from '../api.js';
import { brand } from '../config/brand.js';
import { getAdminToken } from './adminAuth.js';
import { assetOrigin } from './assetUrl.js';

const FORCE_PARAM = 'deployment';
const FORCE_KEY = `${brand.storagePrefix}_deployment_preview`;

const OWN_HOSTS = new Set([
  'www.ai4recruit.com', 'ai4recruit.com', 'ai4recruit.vercel.app',
  'localhost', '127.0.0.1', '[::1]', '::1',
]);
const EXTRA_OWN_HOSTS = String(import.meta.env.VITE_OWN_HOSTS || '')
  .split(',').map(h => h.trim().toLowerCase()).filter(Boolean);

/**
 * True for a host that is ours: the product's domains, Vercel previews, local
 * development (including a phone on the office network) and VITE_OWN_HOSTS.
 */
export function isOwnHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (OWN_HOSTS.has(h) || EXTRA_OWN_HOSTS.includes(h)) return true;
  if (h.endsWith('.ai4recruit.com')) return true;
  // Our own Vercel project and its previews only (ai4recruit-<hash>-<team>.vercel.app).
  // Any other *.vercel.app site is someone else's and can be a client domain.
  if (h.endsWith('.vercel.app')) {
    const label = h.slice(0, -'.vercel.app'.length);
    if (label === 'ai4recruit' || label.startsWith('ai4recruit-')) return true;
  }
  if (h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^(10|127)\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
  return false;
}

/**
 * 'own'          our own site, unchanged
 * 'deployment'   a client domain, config loaded
 * 'unconfigured' a foreign host with no live client domain at this address
 * 'unreachable'  a foreign host, and the API could not be asked
 */
const state = {
  mode: 'own',
  deployment: null,
  preview: false,
  forcedUrl: null,
};

export const getDeployment = () => state.deployment;
export const isDeploymentMode = () => state.mode === 'deployment' && !!state.deployment;
export const deploymentState = () => state.mode;
/** The ?deployment= address this tab is forced to, if any. */
export const forcedDeploymentUrl = () => state.forcedUrl;
/** True when an admin is previewing a deployment that is not live yet. */
export const isDeploymentPreview = () => state.preview;

/** Reads ?deployment= (and remembers it for the tab), or the remembered value. */
function readForced() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has(FORCE_PARAM)) {
      const value = (params.get(FORCE_PARAM) || '').trim();
      if (!value || value === 'off') sessionStorage.removeItem(FORCE_KEY);
      else sessionStorage.setItem(FORCE_KEY, value);
      // The parameter has done its job; keep it out of links copied from here on.
      params.delete(FORCE_PARAM);
      const query = params.toString();
      window.history.replaceState(window.history.state, '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
      return value && value !== 'off' ? value : null;
    }
    return sessionStorage.getItem(FORCE_KEY);
  } catch {
    return null;
  }
}

export function exitDeploymentPreview() {
  try { sessionStorage.removeItem(FORCE_KEY); } catch { /* private mode */ }
}

/**
 * On a client's host the API is not on the same origin. When the build has no
 * absolute VITE_API_URL, calls go to /api on our asset origin, which the
 * frontend host rewrites to the API (see vercel.json).
 */
function pointApiAtOurOrigin() {
  if (import.meta.env.VITE_API_URL) return;
  const origin = assetOrigin();
  if (origin) api.defaults.baseURL = `${origin}/api`;
}

function setMeta(selector, attr, value) {
  const tag = document.head.querySelector(selector);
  if (tag && value) tag.setAttribute(attr, value);
}

/** A tab icon for a client with neither an icon nor a logo: their initial on their colour. */
function letterIcon(name, color) {
  const letter = [...String(name || '').trim()][0]?.toUpperCase() || 'C';
  const safe = letter.replace(/[&<>]/g, '');
  const fill = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#1F3AE0';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + `<rect width="64" height="64" rx="14" fill="${fill}"/>`
    + `<text x="32" y="45" font-family="Arial,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="#fff">${safe}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Puts the client's name, logo and colour in place of ours. */
function applyBranding(d) {
  const name = d.brand?.name || d.clientName;
  brand.name = name;
  brand.whiteLabel = true;
  brand.logoUrl = d.brand?.logoUrl || null;
  brand.primaryColor = d.brand?.primaryColor || null;
  brand.sectionName = d.sectionName || 'Careers';
  brand.tagline = d.seo?.title || brand.sectionName;
  brand.description = d.seo?.description
    || `${brand.sectionName} at ${name}: apply, take your assessment and follow your application in one place.`;

  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-deployment', d.slug || '');
  document.title = d.seo?.title || `${brand.sectionName} | ${name}`;
  setMeta('meta[name="application-name"]', 'content', name);
  setMeta('meta[name="apple-mobile-web-app-title"]', 'content', name);
  setMeta('meta[name="author"]', 'content', name);
  setMeta('meta[property="og:site_name"]', 'content', name);
  if (brand.primaryColor) setMeta('meta[name="theme-color"]', 'content', brand.primaryColor);

  // Our site-level structured data names AI4RECRUIT at www.ai4recruit.com. On
  // the client's site that would be wrong, so it goes; pages add their own.
  document.head.querySelectorAll('script[type="application/ld+json"]:not([id])').forEach(s => s.remove());
  // The web-app manifest describes our app; the client's icon replaces ours.
  document.head.querySelectorAll('link[rel="manifest"]').forEach(l => l.remove());
  document.head.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').forEach(l => l.remove());
  for (const rel of ['icon', 'apple-touch-icon']) {
    const icon = document.createElement('link');
    icon.rel = rel;
    icon.href = d.brand?.faviconUrl || brand.logoUrl || letterIcon(name, brand.primaryColor);
    document.head.appendChild(icon);
  }
}

/**
 * Decides the mode and, on a client's host, loads its config. Resolves once
 * it is safe to render. Never rejects.
 */
export async function initDeployment() {
  if (typeof window === 'undefined') return state.mode;

  const host = window.location.hostname;
  const ownHost = import.meta.env.DEV || isOwnHost(host);
  const forced = ownHost ? readForced() : null;
  // ai4recruit-*.vercel.app is usually one of our own previews, but a client
  // can pick such a name too (ai4recruit-demo.vercel.app/campus-recruit). On
  // those hosts ask the API first, and stay our own site when no live client
  // domain is there.
  const askFirst = ownHost && !forced && !import.meta.env.DEV && isPreviewLikeHost(host);
  if (ownHost && !forced && !askFirst) {
    state.mode = 'own';
    return state.mode;
  }
  const apiBefore = api.defaults.baseURL;

  let origin = window.location.origin;
  let path = window.location.pathname;
  if (forced) {
    try {
      const target = new URL(/^[a-z]+:\/\//i.test(forced) ? forced : `https://${forced}`);
      origin = target.origin;
      path = target.pathname;
      state.forcedUrl = target.toString().replace(/\/$/, '');
    } catch {
      exitDeploymentPreview();
      state.mode = 'own';
      return state.mode;
    }
  } else {
    pointApiAtOurOrigin();
  }

  const adminToken = forced ? getAdminToken() : null;
  try {
    const { data } = await api.get('/public/deployment', {
      params: { origin, path },
      timeout: 15_000,
      _noSession: true,
      ...(adminToken ? { headers: { Authorization: `Bearer ${adminToken}` } } : {}),
    });
    state.deployment = data.deployment;
    state.preview = !!(forced || data.preview);
    state.mode = 'deployment';
    applyBranding(data.deployment);
  } catch (err) {
    if (askFirst) {
      api.defaults.baseURL = apiBefore;
      state.mode = 'own';
    } else {
      state.mode = err?.response?.status === 404 ? 'unconfigured' : 'unreachable';
    }
  }
  return state.mode;
}

/** A *.vercel.app name starting "ai4recruit-": our preview, or a client that chose it. */
function isPreviewLikeHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return h.endsWith('.vercel.app') && h.slice(0, -'.vercel.app'.length).startsWith('ai4recruit-');
}

/**
 * The router's basename: the deployment's path ("/campus-recruit") when the
 * page is under it, "/" otherwise. Never Vite's BASE_URL, which on a client
 * domain is an absolute asset origin, not a path.
 */
export function getBasename() {
  const d = state.deployment;
  if (!isDeploymentMode() || !d?.basePath || d.basePath === '/') return '/';
  const current = window.location.pathname;
  const base = d.basePath.toLowerCase();
  const lower = current.toLowerCase();
  if (lower === base || lower.startsWith(`${base}/`)) return current.slice(0, d.basePath.length);
  return '/';
}

/** A path inside the app as the browser must see it, for full-page navigations. */
export function appPath(path = '/') {
  const base = getBasename();
  const p = path.startsWith('/') ? path : `/${path}`;
  return base === '/' ? p : `${base}${p === '/' ? '/' : p}`;
}

/**
 * The public address of a page on the client domain:
 * "/login" -> "https://www.example.com/campus-recruit/login". Null outside one.
 */
export function deploymentUrl(path = '/') {
  const d = state.deployment;
  if (!isDeploymentMode() || !d?.publicUrl) return null;
  const p = String(path || '/');
  if (/^https?:\/\//i.test(p)) return p;
  return `${d.publicUrl}${p.startsWith('/') ? '' : '/'}${p}`;
}
