// One loader for the face-detection models, shared by the pre-start
// environment check and the in-test proctor widget. Both run on the same
// candidate visit, and the second should not fetch and initialise the weights
// all over again.

// Model weights, served from a CDN. If they fail to load the face checks are
// skipped - the rest of proctoring still works.
export const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

let detectorPromise = null;
let landmarksPromise = null;

/** face-api with the tiny face detector loaded. Retries after a failure. */
export function loadFaceDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const faceapi = await import('@vladmandic/face-api');
      await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL);
      return faceapi;
    })().catch(err => { detectorPromise = null; throw err; });
  }
  return detectorPromise;
}

/** face-api with the detector and the 68-point tiny landmark net loaded. */
export function loadFaceLandmarks() {
  if (!landmarksPromise) {
    landmarksPromise = (async () => {
      const faceapi = await loadFaceDetector();
      await faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL);
      return faceapi;
    })().catch(err => { landmarksPromise = null; throw err; });
  }
  return landmarksPromise;
}

/** The detector settings every check uses, so "one face" means the same thing everywhere. */
export function detectorOptions(faceapi) {
  return new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });
}

/**
 * Draws detection boxes (in the video's native pixel space) onto a canvas laid
 * over the displayed video. The video uses object-cover, so the two do not
 * share a simple scale - this replicates cover's crop math.
 */
export function drawFaceBoxes(canvas, video, boxes, color) {
  const dw = video?.clientWidth, dh = video?.clientHeight;
  if (!canvas || !dw || !dh) return;
  if (canvas.width !== dw) canvas.width = dw;
  if (canvas.height !== dh) canvas.height = dh;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, dw, dh);
  if (!boxes?.length) return;
  const vw = video.videoWidth || 320, vh = video.videoHeight || 240;
  const scale = Math.max(dw / vw, dh / vh);
  const ox = (dw - vw * scale) / 2, oy = (dh - vh * scale) / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (const box of boxes) {
    ctx.strokeRect(box.x * scale + ox, box.y * scale + oy, box.width * scale, box.height * scale);
  }
}

/** Mean luma of a frame, 0-255, from a small downscaled copy. */
export function frameBrightness(video, work) {
  work.width = 64;
  work.height = 48;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, 64, 48);
  const { data } = ctx.getImageData(0, 0, 64, 48);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  return sum / (data.length / 4);
}
