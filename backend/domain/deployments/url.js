// Address rules for client domains ("deployments").
//
// A client domain is AI4RECRUIT served on a client's own site under a path,
// e.g. https://www.example.com/campus-recruit. The client's edge proxies that path
// to our frontend; the app notices it is on a foreign host and asks the API
// which deployment it is (see routes/deployments.js).
//
// Everything here is pure - no store, no network - so it can be checked on its
// own. The persistence and the cache live in deployments.js.

/** First path segments our own frontend host already uses for something else. */
const RESERVED_SEGMENTS = new Set(['api', 'assets', '.well-known', 'ai4recruit']);

const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Thrown for an address that cannot be used. The message is shown to the operator as is. */
export class DeploymentUrlError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DeploymentUrlError';
    this.status = 400;
  }
}

/**
 * True for a host that is ours: the product's own domains, any Vercel preview,
 * our API host and anything else in `extraHosts`. A client domain can never be
 * one of these - pointing a "client" at ourselves would loop.
 */
export function isOwnHost(hostname, extraHosts = []) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (host === 'ai4recruit.com' || host.endsWith('.ai4recruit.com')) return true;
  // Only our own Vercel project: ai4recruit.vercel.app and its previews
  // (ai4recruit-<hash>-<team>.vercel.app, ai4recruit-git-<branch>-...). Any
  // other *.vercel.app site belongs to someone else and can be a client.
  if (host.endsWith('.vercel.app')) {
    const label = host.slice(0, -'.vercel.app'.length);
    if (label === 'ai4recruit' || label.startsWith('ai4recruit-')) return true;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return extraHosts.map(h => String(h || '').toLowerCase()).filter(Boolean).includes(host);
}

/** The host part of each URL in a list, skipping anything that does not parse. */
export function hostsOf(urls = []) {
  const out = [];
  for (const raw of urls) {
    try {
      out.push(new URL(String(raw)).hostname.toLowerCase());
    } catch { /* not a URL - nothing to add */ }
  }
  return out;
}

/**
 * Normalises what an operator typed into the address the client will publish.
 *
 *   "www.example.com/campus-recruit/"         -> https://www.example.com/campus-recruit
 *   "https://WWW.Example.com//campus-recruit" -> https://www.example.com/campus-recruit
 *   "https://careers.example.com"             -> https://careers.example.com   (basePath "/")
 *
 * Returns { publicUrl, origin, basePath, hostname }. Throws DeploymentUrlError
 * with a message fit for the form when the address cannot be used.
 */
export function normalisePublicUrl(input, { extraOwnHosts = [] } = {}) {
  let raw = String(input ?? '').trim();
  if (!raw) throw new DeploymentUrlError('Enter the public address, e.g. https://www.example.com/campus-recruit');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new DeploymentUrlError('That is not a web address. Use the form https://www.example.com/campus-recruit');
  }

  if (url.protocol !== 'https:') {
    throw new DeploymentUrlError('Use an https:// address. Browsers block the camera and microphone on plain http, so proctoring would not work.');
  }
  if (url.username || url.password) {
    throw new DeploymentUrlError('Leave the user name and password out of the address.');
  }
  if (url.search || url.hash) {
    throw new DeploymentUrlError('Leave out any ?query or #fragment - just the domain and the path.');
  }

  const hostname = url.hostname.toLowerCase();
  if (hostname.startsWith('[') || IPV4.test(hostname)) {
    throw new DeploymentUrlError('Use the client\'s domain name, not an IP address.');
  }
  if (!hostname.includes('.')) {
    throw new DeploymentUrlError('Use the client\'s full domain name, e.g. www.example.com.');
  }
  if (isOwnHost(hostname, extraOwnHosts)) {
    throw new DeploymentUrlError('That is one of our own addresses. Enter the client\'s address, e.g. https://www.example.com/campus-recruit');
  }

  const segments = url.pathname.split('/').filter(Boolean);
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment === '.' || segment === '..') {
      throw new DeploymentUrlError('The path can only contain letters, numbers, dots, dashes and underscores, e.g. /campus-recruit');
    }
  }
  if (segments.length && RESERVED_SEGMENTS.has(segments[0].toLowerCase())) {
    throw new DeploymentUrlError(`The path cannot start with /${segments[0]} - that is already used by the app itself. Pick another, e.g. /campus-recruit`);
  }
  if (segments.length > 4) {
    throw new DeploymentUrlError('Keep the path to four parts or fewer, e.g. /careers/campus-recruit');
  }

  const basePath = segments.length ? `/${segments.join('/')}` : '/';
  const origin = url.origin.toLowerCase();
  const publicUrl = basePath === '/' ? origin : `${origin}${basePath}`;
  return { publicUrl, origin, basePath, hostname };
}

/**
 * A short, readable id built from the address: "/campus-recruit" gives
 * "campus-recruit", "/careers/campus" gives "careers-campus" and a bare
 * subdomain such as careers.example.com gives "careers-example-com".
 */
export function slugFromUrl({ basePath, hostname }) {
  const source = basePath && basePath !== '/'
    ? basePath.split('/').filter(Boolean).join('-')
    : String(hostname || '').replace(/\./g, '-');
  const slug = source.toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  return slug || 'client';
}

/** "campus-recruit" -> "Campus Recruit": the section's display name. */
export function sectionNameFrom(basePath, fallback = 'Careers') {
  const last = String(basePath || '').split('/').filter(Boolean).pop();
  if (!last) return fallback;
  return last.split(/[-_.]+/).filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ') || fallback;
}

/**
 * The origin a browser reports, normalised the way stored origins are:
 * lower case, no path, no trailing slash. Null when it does not parse.
 */
export function normaliseOrigin(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** True when `pathname` sits at or under `basePath`, on a segment boundary. */
export function pathMatches(basePath, pathname) {
  const base = String(basePath || '/').toLowerCase();
  if (base === '/') return true;
  const path = String(pathname || '/').toLowerCase();
  return path === base || path.startsWith(`${base}/`);
}

/**
 * The deployment for a page: same origin, and the longest basePath that
 * prefixes the path. "/campus-recruit/india" beats "/campus-recruit" for a page
 * under the first, and "/campus-recruit-old" is never matched by "/campus-recruit".
 */
export function findBestMatch(deployments, origin, pathname) {
  const wanted = normaliseOrigin(origin);
  if (!wanted) return null;
  let best = null;
  for (const d of deployments || []) {
    if (!d || d.origin !== wanted) continue;
    if (!pathMatches(d.basePath, pathname)) continue;
    if (!best || String(d.basePath).length > String(best.basePath).length) best = d;
  }
  return best;
}

/** "#1f3ae0" / "#13E" -> "#1f3ae0" / "#1133ee"; null for anything else. */
export function normaliseHexColor(value) {
  const raw = String(value || '').trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return `#${hex.toLowerCase()}`;
}
