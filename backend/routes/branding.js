// Company branding: the logo a recruiter puts on their offer letters.
//
// The image lives under `logo:<email>`; the user record only gets a small
// `branding` marker, because it is read on nearly every request. See
// domain/branding/currentLogo.js for how the letters use the two.

import express, { Router } from 'express';
import { store } from '../data/store.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute } from '../shared/validate.js';
import {
  inspectLogo, logoVersion, LOGO_MAX_BYTES, LOGO_MIMES,
} from '../domain/branding/logo.js';
import { logoMarker } from '../domain/branding/currentLogo.js';

const router = Router();

// The upload is the raw image bytes rather than a base64 data URL inside JSON:
// no third added by the encoding, and the parser enforces the cap on the
// decoded file itself, so the app-wide 256kb JSON limit stays as it is.
const readImage = express.raw({ type: LOGO_MIMES, limit: LOGO_MAX_BYTES });

// Each upload is a write of up to 300 KB to the production store, so a script
// in a loop gets stopped long before it costs anything.
const uploadLimiter = rateLimit({
  name: 'logo-upload',
  max: 20,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || 'unknown',
});

/** What the settings page needs: the image itself, inline, plus its facts. */
function view(logo) {
  if (!logo?.data) return { hasLogo: false, logo: null };
  return {
    hasLogo: true,
    logo: {
      dataUrl: `data:${logo.mime};base64,${logo.data}`,
      mime: logo.mime,
      width: logo.width,
      height: logo.height,
      bytes: logo.bytes,
      version: logo.version,
      updatedAt: logo.updatedAt,
    },
  };
}

// ── Current logo ──
router.get('/', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  const logo = logoMarker(user) ? await store.getLogo(req.user.email) : null;
  res.setHeader('Cache-Control', 'no-store');
  res.json(view(logo));
}));

// ── Upload or replace ──
// Body: the PNG or JPEG bytes, with a matching Content-Type.
router.put('/logo', requireAuth, uploadLimiter, readImage, asyncRoute(async (req, res) => {
  const declared = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!LOGO_MIMES.includes(declared)) {
    return res.status(415).json({ error: 'Upload the logo as a PNG or JPEG file.' });
  }

  const buf = Buffer.isBuffer(req.body) ? req.body : null;
  const { info, error } = inspectLogo(buf, declared);
  if (error) return res.status(400).json({ error });

  const email = req.user.email;
  const logo = {
    mime: info.mime,
    width: info.width,
    height: info.height,
    bytes: buf.length,
    data: buf.toString('base64'),
    version: logoVersion(buf),
    updatedAt: new Date().toISOString(),
  };

  // Bytes first, marker second. On a first upload nothing reads the key until
  // the marker exists, so a failure in between leaves every letter as it was.
  await store.saveLogo(email, logo);
  const updated = await store.updateUser(email, (u) => {
    u.branding = { hasLogo: true, logoUpdatedAt: logo.updatedAt, logoVersion: logo.version };
  });
  if (!updated) {
    await store.deleteLogo(email).catch(() => {});
    return res.status(404).json({ error: 'This account no longer exists.' });
  }

  res.json(view(logo));
}));

// ── Remove ──
router.delete('/logo', requireAuth, asyncRoute(async (req, res) => {
  const email = req.user.email;

  // Marker first: once it is gone every letter is back to its plain look,
  // even if deleting the bytes afterwards fails.
  const updated = await store.updateUser(email, (u) => { delete u.branding; });
  if (!updated) return res.status(404).json({ error: 'This account no longer exists.' });
  await store.deleteLogo(email);

  res.json({ hasLogo: false, logo: null });
}));

export default router;
