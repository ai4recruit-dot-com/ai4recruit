// Making sure the logo in an email is actually a logo.
//
// EMAIL_LOGO_URL is a URL typed by a person, and the failure mode is nasty:
// point it at a single-page app and the request does not fail. The SPA's
// catch-all answers with its own HTML shell, 200 OK, and the mail client
// renders a broken-image icon. Nothing logs, nothing throws, and the only way
// to find out is to open an inbox and look.
//
// That is exactly what happened here:
//
//   https://www.ai4sees.com/ai4recruit/Ai4see-logo-CFFvlTlG.png
//     -> 200  text/html  493 bytes        (the parent site's shell)
//
//   https://<this api>/logo.png
//     -> 200  image/png  45511 bytes      (the actual file)
//
// So the URL is checked once on boot. If it does not return an image, this
// server's own copy is used instead — it serves backend/public at its root, so
// it is the one origin that is guaranteed to have the file. The configured
// value still wins whenever it works; it just cannot silently break the logo
// in every email any more.

import { env, brandLogoUrl, primaryFrontendUrl } from './env.js';

/**
 * The URL emails actually use. Starts as the configured one and is corrected
 * on boot if that turns out not to be an image.
 */
let activeLogoUrl = brandLogoUrl;
let verified = false;

export const currentLogoUrl = () => activeLogoUrl;

/** This server's own copy — the fallback that cannot be misconfigured. */
function ownLogoUrl() {
  const origin = (env.publicApiUrl || '').replace(/\/$/, '');
  return origin ? `${origin}/logo.png` : null;
}

async function servesAnImage(url) {
  try {
    // GET rather than HEAD: a CDN or SPA host may not implement HEAD, and a
    // 405 there would look like a broken URL when the file is fine.
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'image/*' },
      signal: AbortSignal.timeout(8000),
      redirect: 'follow',
    });
    if (!res.ok) return { ok: false, why: `HTTP ${res.status}` };

    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/')) {
      return { ok: false, why: `returns ${type.split(';')[0] || 'no content-type'}, not an image` };
    }
    return { ok: true, type };
  } catch (err) {
    return { ok: false, why: err.name === 'TimeoutError' ? 'timed out' : err.message };
  }
}

/**
 * Checks the configured logo once and switches to the fallback if it is wrong.
 *
 * Never throws and never blocks anything important: the worst case is that
 * emails keep the URL they would have used anyway. Called from server.js after
 * the port is open, so a slow host cannot delay the boot.
 */
export async function verifyBrandLogo() {
  if (verified) return activeLogoUrl;
  verified = true;

  const configured = brandLogoUrl;
  const result = await servesAnImage(configured);

  if (result.ok) {
    console.log(`[brand] email logo OK — ${configured}`);
    return activeLogoUrl;
  }

  const fallback = ownLogoUrl();
  console.error('');
  console.error(`[brand] EMAIL LOGO IS BROKEN: ${configured}`);
  console.error(`[brand]   ${result.why}`);

  if (!fallback) {
    console.error('[brand]   No fallback available — set PUBLIC_API_URL so this server can serve its own copy.');
    console.error(`[brand]   Emails will show a broken image until EMAIL_LOGO_URL points at a real image.`);
    console.error('');
    return activeLogoUrl;
  }

  if (fallback === configured) {
    console.error('[brand]   The fallback is the same URL, so there is nothing to switch to.');
    console.error('');
    return activeLogoUrl;
  }

  const alt = await servesAnImage(fallback);
  if (!alt.ok) {
    console.error(`[brand]   Fallback ${fallback} is also unusable (${alt.why}).`);
    console.error('');
    return activeLogoUrl;
  }

  activeLogoUrl = fallback;
  console.error(`[brand]   Using this server's own copy instead: ${fallback}`);
  console.error(`[brand]   Fix it permanently: EMAIL_LOGO_URL=${fallback}`);
  console.error('');
  return activeLogoUrl;
}

/** For the config doctor, so the panel can report the same thing. */
export function logoStatus() {
  return {
    configured: brandLogoUrl,
    active: activeLogoUrl,
    corrected: activeLogoUrl !== brandLogoUrl,
    checked: verified,
    siteOrigin: primaryFrontendUrl,
  };
}
