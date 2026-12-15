// Images on Cloudinary instead of inside database records.
//
// Webcam snapshots, case-study photos, company logos and drawn signatures used
// to be stored as base64 text in the database. They now go to Cloudinary and
// the record keeps only the https URL, which is a third smaller than the base64
// and keeps database rows small.
//
// Quality: the file is stored exactly as uploaded - no resizing, no re-encoding.
// JPEGs from the browser are already compressed, and re-compressing them would
// lose detail, so nothing is transformed. Moving from base64 text to binary is
// itself the saving.
//
// Everything degrades gracefully: with CLOUDINARY_URL blank, or Cloudinary
// unreachable, the image is kept inline as before and the app carries on.

import crypto from 'node:crypto';

const DATA_URL = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/;

function config() {
  const raw = (process.env.CLOUDINARY_URL || '').trim().replace(/^CLOUDINARY_URL=/, '');
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'cloudinary:' || !u.username || !u.password || !u.hostname) return null;
    return { apiKey: decodeURIComponent(u.username), apiSecret: decodeURIComponent(u.password), cloud: u.hostname };
  } catch {
    return null;
  }
}

export const mediaConfigured = () => !!config();

const ROOT = 'ai4recruit';

const sign = (params, secret) => {
  const base = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(base + secret).digest('hex');
};

/** True for a URL this app stored on its own Cloudinary account. */
export function isMediaUrl(value) {
  const c = config();
  if (!c || typeof value !== 'string') return false;
  return value.startsWith(`https://res.cloudinary.com/${c.cloud}/image/upload/`);
}

/**
 * Uploads a base64 data URL and returns its https URL. Returns the data URL
 * unchanged when Cloudinary is not set up or the upload fails, so the caller
 * can store whichever comes back.
 *
 * @param {string} dataUrl     data:image/...;base64,...
 * @param {string} folder      e.g. `assessments/<id>/snapshots`
 */
export async function storeImage(dataUrl, folder) {
  const c = config();
  if (!c || typeof dataUrl !== 'string' || !DATA_URL.test(dataUrl)) return dataUrl;
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    public_id: `${ROOT}/${folder}/${crypto.randomUUID()}`,
    timestamp,
  };
  const form = new FormData();
  form.set('file', dataUrl);
  form.set('api_key', c.apiKey);
  for (const [k, v] of Object.entries(params)) form.set(k, String(v));
  form.set('signature', sign(params, c.apiSecret));
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.secure_url) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    remember(body.secure_url, dataUrl);
    return body.secure_url;
  } catch (err) {
    console.error('[media] upload failed, keeping the image inline:', err.message);
    return dataUrl;
  }
}

// Recently read images, so a logo drawn on every offer PDF or a photo in a
// report is not downloaded again each time. Stored URLs never change content.
const CACHE_MAX_BYTES = 40 * 1024 * 1024;
const cache = new Map();
let cacheBytes = 0;
function remember(url, dataUrl) {
  if (cache.has(url)) return;
  const size = dataUrl.length;
  if (size > CACHE_MAX_BYTES / 4) return;
  cache.set(url, dataUrl);
  cacheBytes += size;
  for (const [k, v] of cache) {
    if (cacheBytes <= CACHE_MAX_BYTES) break;
    cache.delete(k);
    cacheBytes -= v.length;
  }
}

/**
 * The image as a data URL, whether it was stored inline or on Cloudinary.
 * Null when it cannot be read. Only this account's Cloudinary URLs are fetched.
 */
export async function readImage(value) {
  if (typeof value !== 'string' || !value) return null;
  if (value.startsWith('data:')) return value;
  if (!isMediaUrl(value)) return null;
  const hit = cache.get(value);
  if (hit) {
    cache.delete(value);
    cache.set(value, hit); // most recently used last
    return hit;
  }
  try {
    const res = await fetch(value, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const dataUrl = `data:${mime};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
    remember(value, dataUrl);
    return dataUrl;
  } catch (err) {
    console.error('[media] could not read an image:', err.message);
    return null;
  }
}

/** Raw bytes and type of a data URL. */
export function decodeDataUrl(dataUrl) {
  const m = DATA_URL.exec(dataUrl || '');
  return m ? { mime: m[1], buffer: Buffer.from(m[2], 'base64') } : null;
}

/** Deletes one stored image. Best effort: a leftover file costs storage, nothing else. */
export async function deleteImage(url) {
  const c = config();
  if (!c || !isMediaUrl(url)) return;
  const m = /\/image\/upload\/(?:v\d+\/)?(.+)\.[a-z0-9]+$/i.exec(url);
  if (!m) return;
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { public_id: m[1], timestamp };
  const form = new FormData();
  form.set('public_id', m[1]);
  form.set('timestamp', String(timestamp));
  form.set('api_key', c.apiKey);
  form.set('signature', sign(params, c.apiSecret));
  try {
    await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/image/destroy`, { method: 'POST', body: form, signal: AbortSignal.timeout(15_000) });
    cache.delete(url);
  } catch (err) {
    console.error('[media] delete failed:', err.message);
  }
}

/** Deletes every image under a folder, e.g. all snapshots of a deleted assessment. */
export async function deleteFolder(folder) {
  const c = config();
  if (!c || !folder) return;
  const prefix = encodeURIComponent(`${ROOT}/${folder}/`);
  const auth = `Basic ${Buffer.from(`${c.apiKey}:${c.apiSecret}`).toString('base64')}`;
  try {
    await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/resources/image/upload?prefix=${prefix}`, {
      method: 'DELETE',
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error('[media] folder delete failed:', err.message);
  }
}
