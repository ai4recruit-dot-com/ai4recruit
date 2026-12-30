// The path this site is served under: "/" for the root of a domain, or for
// example "/careers". It is set at build time with VITE_BASE_PATH.

const BASE = String(import.meta.env.BASE_URL || '/').replace(/\/$/, '');

/** For the router: "/careers", or "/" at the root. */
export const getBasename = () => BASE || '/';

/** A page of this site as the browser must see it, for full-page navigations. */
export function appPath(path = '/') {
  return `${BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** The current page without the base path, as the router sees it. */
export function routerPath() {
  const path = window.location.pathname;
  return BASE && path.startsWith(BASE) ? path.slice(BASE.length) || '/' : path;
}

export const isInsideBase = (path = window.location.pathname) => (
  !BASE || path === BASE || path.startsWith(`${BASE}/`));

/** The full address of a page, for links that are copied or shared. */
export const publicLink = (path = '/') => `${window.location.origin}${appPath(path)}`;
