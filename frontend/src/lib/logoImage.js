// Prepares a company logo for upload.
//
// Every logo is redrawn on a canvas, even one that is already small enough.
// That fits it within 600x200 with its proportions kept, drops metadata such
// as a photo's GPS position, and always produces a plain 8-bit PNG or JPEG -
// the forms the PDF renderer on the server can embed.

export const LOGO_MAX_WIDTH = 600;
export const LOGO_MAX_HEIGHT = 200;
// Must match LOGO_MAX_BYTES in backend/domain/branding/logo.js.
export const LOGO_MAX_BYTES = 300 * 1024;

const ACCEPTED = ['image/png', 'image/jpeg'];
// Anything larger is almost certainly not a logo, and decoding it can stall a phone.
const MAX_SOURCE_BYTES = 15 * 1024 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image.')); };
    img.src = url;
  });
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('That image could not be processed.'))),
      type,
      quality,
    );
  });
}

/**
 * Resolves to { blob, width, height, previewUrl }. The caller owns previewUrl
 * and should revoke it when done. Rejects with a message fit to show as is.
 */
export async function prepareLogo(file) {
  if (!file) throw new Error('Choose an image file.');
  if (!ACCEPTED.includes(file.type)) {
    // Named because these are the usual ones people try, and the reason is not obvious.
    throw new Error('Use a PNG or JPEG file. WebP, SVG and GIF logos cannot be printed on the PDF offer letter.');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('That file is over 15 MB. Export a smaller version of your logo and try again.');
  }

  const img = await loadImage(file);
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('That image has no size.');

  // PNG stays PNG so a transparent background stays transparent.
  const type = file.type;
  let scale = Math.min(LOGO_MAX_WIDTH / img.naturalWidth, LOGO_MAX_HEIGHT / img.naturalHeight, 1);

  // A few tries, smaller each time, for the rare logo that is still too heavy
  // at full size - a photographic PNG, say.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const quality = type === 'image/jpeg' ? Math.max(0.6, 0.9 - attempt * 0.1) : undefined;
    // eslint-disable-next-line no-await-in-loop
    const blob = await toBlob(canvas, type, quality);
    if (blob.size <= LOGO_MAX_BYTES) {
      return { blob, width, height, previewUrl: URL.createObjectURL(blob) };
    }
    scale *= 0.8;
  }

  throw new Error('That logo is still over 300 KB after resizing. Try a simpler version with fewer colours.');
}
