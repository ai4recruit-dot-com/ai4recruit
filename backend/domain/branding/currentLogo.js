// Which logo an offer letter shows.
//
// The `branding` marker on the user record is the switch; the `logo:<email>`
// key only holds the bytes. Every surface - the candidate page, the PDF, the
// email and the public image URL - checks the marker first, so they always
// agree with each other, and a key left behind by a half-finished write stays
// invisible instead of appearing in some places and not others.
//
// Letters always show the recruiter's CURRENT logo, not a copy taken when the
// offer was sent. A copy per offer would mean up to 300 KB more per offer in
// Redis, and removing a logo would no longer take it off letters already out.

import { store } from '../../data/store.js';

/** { version, updatedAt } when the user has a logo, otherwise null. */
export function logoMarker(user) {
  const branding = user?.branding;
  if (!branding?.hasLogo) return null;
  return { version: branding.logoVersion || null, updatedAt: branding.logoUpdatedAt || null };
}

/**
 * The marker for a recruiter, or null. Never throws: a logo is decoration, and
 * an offer page must not fail because the lookup for one did.
 */
export async function currentLogoMarker(email) {
  try {
    return logoMarker(await store.getUser(email));
  } catch (err) {
    console.error('[branding] logo marker lookup failed:', err.message);
    return null;
  }
}

/** The recruiter's logo record ({ mime, data, width, height, version, ... }), or null. Never throws. */
export async function currentLogo(email) {
  try {
    if (!(await currentLogoMarker(email))) return null;
    const logo = await store.getLogo(email);
    return logo?.data ? logo : null;
  } catch (err) {
    console.error('[branding] logo lookup failed:', err.message);
    return null;
  }
}
