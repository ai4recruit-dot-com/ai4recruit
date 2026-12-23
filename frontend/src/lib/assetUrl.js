// URLs for files in public/ (logos, icons, the share image).
//
// On our own site these are plain root paths. On a client domain such as
// www.example.com/campus-recruit, "/ai4recruit-logo.png" would be requested from
// the client's root, so the build's asset base (VITE_ASSET_BASE, surfaced by Vite as
// import.meta.env.BASE_URL) is put in front: https://www.ai4recruit.com/ai4recruit-logo.png.

const BASE = String(import.meta.env.BASE_URL || '/').replace(/\/$/, '');

/** "/ai4recruit-logo.png" -> "<asset base>/ai4recruit-logo.png". Full URLs pass through. */
export function assetUrl(path = '') {
  const p = String(path || '');
  if (/^(https?:)?\/\//i.test(p) || p.startsWith('data:') || p.startsWith('blob:')) return p;
  return `${BASE}${p.startsWith('/') ? '' : '/'}${p}`;
}

/** The origin assets come from when the build sets an absolute base, else null. */
export function assetOrigin() {
  if (!/^https?:\/\//i.test(BASE)) return null;
  try {
    return new URL(BASE).origin;
  } catch {
    return null;
  }
}
