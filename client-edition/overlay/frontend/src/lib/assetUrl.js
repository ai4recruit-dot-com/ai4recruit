const BASE = String(import.meta.env.BASE_URL || '/').replace(/\/$/, '');

/** The address of a file in the public folder. Full URLs are returned as they are. */
export function assetUrl(path = '') {
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  return `${BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}
