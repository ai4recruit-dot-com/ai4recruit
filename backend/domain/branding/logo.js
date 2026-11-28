// Company logos on offer letters.
//
// Only PNG and JPEG are accepted because those are the two formats PDFKit can
// embed. The type is read from the bytes, not from the Content-Type header or
// a file name: a WebP renamed to .png would otherwise be stored without
// complaint and only fail later, while someone's offer letter is rendering.
//
// Pure functions only, so they can be tested without a database.

import crypto from 'crypto';
import zlib from 'zlib';

/** Decoded size cap. The browser resizes to 600x200 first, so a real logo is far smaller. */
export const LOGO_MAX_BYTES = 300 * 1024;

/**
 * Pixel cap per side. Looser than the 600x200 the browser produces, to leave
 * room for a direct API upload, but bounded: PDFKit decodes a PNG to raw
 * pixels, so a small file claiming 30000x30000 would cost gigabytes.
 */
export const LOGO_MAX_SIDE = 2000;

export const LOGO_MIMES = ['image/png', 'image/jpeg'];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const sized = (mime, width, height) => (width > 0 && height > 0 ? { mime, width, height } : null);

/** Width and height from a JPEG's frame header, or null if it has none. */
function jpegInfo(buf) {
  let i = 2;
  while (i + 9 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    // Padding before a marker is legal.
    if (marker === 0xff) { i += 1; continue; }
    // Markers that carry no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    // Image data or the end, with no frame header before it: not a usable JPEG.
    if (marker === 0xd9 || marker === 0xda) return null;

    const length = buf.readUInt16BE(i + 2);
    if (length < 2) return null;

    // SOF0-SOF15, except C4 (Huffman tables), C8 (reserved) and CC (arithmetic tables).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return sized('image/jpeg', buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5));
    }
    i += 2 + length;
  }
  return null;
}

/**
 * The real type and size of an image, from its bytes alone.
 * Returns { mime, width, height }, or null for anything that is not a PNG or JPEG.
 */
export function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;

  if (PNG_SIGNATURE.every((byte, n) => buf[n] === byte)) {
    // IHDR is always the first chunk: length, 'IHDR', width, height.
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
    return sized('image/png', buf.readUInt32BE(16), buf.readUInt32BE(20));
  }

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return jpegInfo(buf);

  return null;
}

/** Channels per PNG colour type. */
const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * Decodes a PNG's pixel data once, here, and says what is wrong with it.
 *
 * A valid header is not enough. When PDFKit draws a PNG with transparency it
 * inflates the pixels in a callback and throws from there on corrupt data or a
 * bad row filter - outside any try/catch, which takes the whole server down.
 * So anything PDFKit could choke on is refused at upload instead: incomplete
 * chunks, bit depths under 8 (which png-js misreads), interlacing, data that
 * does not inflate to exactly one row per line, and unknown row filters.
 * Browser uploads never trip this, because the canvas always writes a plain
 * 8-bit PNG.
 *
 * Returns null when the data is sound, otherwise a reason.
 */
function pngDataProblem(buf, { width, height }) {
  let pos = 8;
  let header = null;
  let hasPalette = false;
  let ended = false;
  const data = [];

  while (pos + 12 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + length;
    if (end + 4 > buf.length) return 'it is cut short';

    if (type === 'IHDR') header = { bitDepth: buf[start + 8], colorType: buf[start + 9], interlace: buf[start + 12] };
    else if (type === 'PLTE') hasPalette = true;
    else if (type === 'IDAT') data.push(buf.subarray(start, end));
    else if (type === 'IEND') { ended = true; break; }

    pos = end + 4;   // past the CRC
  }

  if (!header || !data.length || !ended) return 'it is incomplete';

  const channels = PNG_CHANNELS[header.colorType];
  if (!channels) return 'it uses an unknown colour type';
  if (header.bitDepth !== 8 && header.bitDepth !== 16) return 'it uses fewer than 8 bits per channel';
  if (header.colorType === 3 && (header.bitDepth !== 8 || !hasPalette)) return 'its palette is invalid';
  if (header.interlace !== 0) return 'it is interlaced';

  const rowBytes = 1 + width * channels * (header.bitDepth / 8);
  const expected = rowBytes * height;

  let pixels;
  try {
    // Bounded, so a small file cannot inflate into an unbounded allocation.
    pixels = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: expected });
  } catch (err) {
    return err?.code === 'ERR_BUFFER_TOO_LARGE' ? 'its image data is the wrong size' : 'its image data is corrupt';
  }
  if (pixels.length !== expected) return 'its image data is the wrong size';

  for (let row = 0; row < height; row += 1) {
    if (pixels[row * rowBytes] > 4) return 'its image data is corrupt';
  }
  return null;
}

/**
 * Checks an uploaded logo. `declared` is the request's Content-Type, which
 * must agree with what the bytes actually are.
 * Returns { info } when it is acceptable, or { error } with a message for the recruiter.
 */
export function inspectLogo(buf, declared) {
  if (!Buffer.isBuffer(buf) || !buf.length) {
    return { error: 'No image was received. Choose a PNG or JPEG file.' };
  }
  if (buf.length > LOGO_MAX_BYTES) {
    return { error: `That logo is ${Math.ceil(buf.length / 1024)} KB. The limit is ${LOGO_MAX_BYTES / 1024} KB.` };
  }

  const info = sniffImage(buf);
  if (!info) return { error: 'That file is not a PNG or JPEG image.' };
  if (declared && declared !== info.mime) {
    return { error: `That file is a ${info.mime === 'image/png' ? 'PNG' : 'JPEG'} but was sent as ${declared}.` };
  }
  if (info.width > LOGO_MAX_SIDE || info.height > LOGO_MAX_SIDE) {
    return { error: `That logo is ${info.width}x${info.height} pixels. Keep each side under ${LOGO_MAX_SIDE}.` };
  }
  if (info.mime === 'image/png') {
    const problem = pngDataProblem(buf, info);
    if (problem) return { error: `That PNG cannot be used because ${problem}. Re-save it and try again.` };
  }
  return { info };
}

/** A short content hash: changes whenever the image does, so it doubles as a cache key. */
export function logoVersion(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/** Scales width x height down to fit inside maxW x maxH, keeping the ratio. Never enlarges. */
export function fitWithin(width, height, maxW, maxH) {
  const scale = Math.min(maxW / width, maxH / height, 1);
  return { width: width * scale, height: height * scale };
}
