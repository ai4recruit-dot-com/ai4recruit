/**
 * Moves images already stored inside database records to Cloudinary, leaving
 * the https URL in their place. New images go there on their own; this is for
 * what was saved before.
 *
 *   node scripts/moveImagesToCloudinary.js --dry-run   count only
 *   node scripts/moveImagesToCloudinary.js             upload and rewrite
 *
 * Covers webcam snapshots (inside assessments), case-study photos
 * (answer-image:*), company logos (logo:*) and drawn signatures (offer:*).
 * Files are uploaded exactly as stored - no resizing or re-encoding. Safe to
 * run again: anything already on Cloudinary is skipped. Run dbBackup.js first.
 */
import 'dotenv/config';
import { redis, store } from '../data/store.js';
import { storeImage, isMediaUrl, mediaConfigured } from '../services/media.js';

const dryRun = process.argv.includes('--dry-run');
const isData = (v) => typeof v === 'string' && v.startsWith('data:image/');
const stats = { snapshots: 0, answerImages: 0, logos: 0, signatures: 0, failed: 0, bytes: 0 };

if (!mediaConfigured()) {
  console.error('CLOUDINARY_URL is not set (cloudinary://<api_key>:<api_secret>@<cloud_name>).');
  process.exit(1);
}

async function keys(match) {
  const [, found] = await redis.scan(0, { match, count: 1000 });
  return found;
}

/** Uploads, counting what moved; returns the URL or null when it did not. */
async function upload(dataUrl, folder, kind) {
  stats.bytes += dataUrl.length;
  if (dryRun) { stats[kind]++; return null; }
  const url = await storeImage(dataUrl, folder);
  if (isMediaUrl(url)) { stats[kind]++; return url; }
  stats.failed++;
  return null;
}

// Webcam snapshots, inside each assessment's sessions.
for (const key of await keys('assessment:*')) {
  const id = key.slice('assessment:'.length);
  // assessment:<id>:sessions and the like are read with their assessment.
  if (id.includes(':')) continue;
  const doc = await store.getAssessment(id, { invites: false });
  const pending = [];
  for (const s of doc?.sessions || []) {
    for (const snap of s.proctoring?.snapshots || []) {
      if (isData(snap.image)) pending.push({ sessionId: s.id, at: snap.at, image: snap.image });
    }
  }
  if (!pending.length) continue;
  // The same picture saved twice is uploaded once.
  const unique = [...new Set(pending.map(p => p.image))];
  const moved = new Map();
  for (let i = 0; i < unique.length; i += 6) {
    await Promise.all(unique.slice(i, i + 6).map(async (image) => {
      const url = await upload(image, `assessments/${id}/snapshots`, 'snapshots');
      if (url) moved.set(image, url);
    }));
  }
  if (moved.size) {
    await store.updateAssessment(id, (a) => {
      for (const s of a.sessions || []) {
        for (const snap of s.proctoring?.snapshots || []) {
          if (moved.has(snap.image)) snap.image = moved.get(snap.image);
        }
      }
    });
  }
  console.log(`assessment ${id.slice(0, 8)}: ${pending.length} snapshots${dryRun ? '' : `, ${moved.size} moved`}`);
}

// Case-study photos.
for (const key of await keys('answer-image:*')) {
  const rec = await redis.get(key);
  if (!isData(rec?.dataUrl)) continue;
  const assessmentId = key.split(':')[1];
  const url = await upload(rec.dataUrl, `assessments/${assessmentId}/answers`, 'answerImages');
  if (url) await redis.set(key, { ...rec, dataUrl: undefined, url }, { keepTtl: true });
}

// Company logos.
for (const key of await keys('logo:*')) {
  const logo = await redis.get(key);
  if (!logo?.data || logo.url) continue;
  const url = await upload(`data:${logo.mime};base64,${logo.data}`, 'logos', 'logos');
  if (url) await redis.set(key, { ...logo, data: undefined, url }, { keepTtl: true });
}

// Drawn signatures on offers.
for (const key of await keys('offer:*')) {
  const offer = await redis.get(key);
  if (offer?.signature?.type !== 'draw' || !isData(offer.signature.value)) continue;
  const url = await upload(offer.signature.value, `offers/${offer.id}`, 'signatures');
  if (url) await store.updateOffer(offer.id, (o) => { if (o.signature) o.signature.value = url; });
}

console.log(`${dryRun ? 'Would move' : 'Moved'}: ${stats.snapshots} snapshots, ${stats.answerImages} case-study photos, `
  + `${stats.logos} logos, ${stats.signatures} signatures (${(stats.bytes / 1048576).toFixed(1)} MB of base64).`
  + `${stats.failed ? ` ${stats.failed} could not be uploaded and stay in the database.` : ''}`);
process.exit(stats.failed ? 1 : 0);
