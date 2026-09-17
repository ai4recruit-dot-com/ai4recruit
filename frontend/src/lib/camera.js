// Asking for the camera, and explaining it when the ask fails.
//
// Two screens need the camera - the consent step before an assessment starts,
// and the proctoring widget during it - and both had the same shape of bug:
//
//   try { await navigator.mediaDevices.getUserMedia(...) }
//   catch { setError('Allow access in your browser, then try again.') }
//
// The error was thrown away, so every failure produced the same sentence. When
// the real cause was an insecure origin or an email app's in-app browser, that
// sentence was actively wrong: the browser never showed a prompt and never
// would, so "allow access" describes a dialog that does not exist. Which is
// exactly how it gets reported - "it doesn't even ask for permission".
//
// So: one place that asks, one place that explains, shared by both callers.

/**
 * Gmail, Instagram, LinkedIn and friends render pages in a stripped-down
 * WebView that commonly refuses getUserMedia outright. Worth detecting,
 * because the only real fix is to open the link in a proper browser and no
 * amount of tapping "allow" will help.
 */
export function isInAppBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /FBAN|FBAV|Instagram|Line\/|Twitter|LinkedInApp|GSA\//i.test(navigator.userAgent || '');
}

/** Is the camera API even present? It is absent, not restricted, over http. */
export function cameraSupported() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Why the camera could not be opened, and what the person can do about it.
 *
 * Returns { title, detail, canRetry }. `canRetry` is false when tapping again
 * genuinely cannot help, so the interface does not offer a button that is
 * guaranteed to fail.
 */
export function cameraFailure(err) {
  const inApp = isInAppBrowser();

  // navigator.mediaDevices does not exist outside a secure context, so reading
  // .getUserMedia off it throws a TypeError. This is the most confusing case of
  // all, because no prompt ever appears and the old copy told people to answer
  // a prompt.
  if (err?.code === 'INSECURE_CONTEXT' || err?.code === 'UNSUPPORTED') {
    return {
      code: 'insecure',
      title: 'The camera needs a secure connection',
      detail: inApp
        ? 'Open this link in Chrome or Safari rather than inside your email app. Your browser will not '
          + 'offer the camera here, so no permission prompt can appear.'
        : 'A browser only allows camera access on an https:// address. On http:// - or an IP address '
          + 'like 192.168.x.x - no permission prompt will ever appear.',
      canRetry: false,
    };
  }

  switch (err?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: 'denied',
        title: 'Camera permission is blocked',
        detail: inApp
          ? 'Email apps usually refuse camera access. Open this link in Chrome or Safari, then allow the camera.'
          : 'Tap the padlock or camera icon next to the address bar, set Camera to Allow, then try again. '
            + 'A browser will not ask a second time once it has been refused.',
        canRetry: true,
      };

    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'no-device',
        title: 'No camera found',
        detail: 'This device does not report a camera the browser can use.',
        canRetry: true,
      };

    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: 'busy',
        title: 'The camera is already in use',
        detail: 'Another app or browser tab is holding the camera. Close it, then try again.',
        canRetry: true,
      };

    case 'OverconstrainedError':
      return {
        code: 'constraints',
        title: 'Camera settings not supported',
        detail: 'The camera could not provide the requested video size. Try again.',
        canRetry: true,
      };

    case 'AbortError':
      return {
        code: 'aborted',
        title: 'Starting the camera was interrupted',
        detail: 'Something interrupted the camera. Try again.',
        canRetry: true,
      };

    case 'SecurityError':
      return {
        code: 'blocked',
        title: 'Camera access was blocked',
        detail: inApp
          ? 'Open this link in Chrome or Safari and try again.'
          : 'The page is not allowed to use the camera. If it is embedded in another site, open it directly.',
        canRetry: false,
      };

    default:
      return {
        code: 'unknown',
        title: 'The camera could not be started',
        detail: err?.message || 'The browser did not say why. Try again, or use a different browser.',
        canRetry: true,
      };
  }
}

/**
 * Requests a camera stream, throwing an error the caller can hand to
 * cameraFailure().
 *
 * `facingMode: 'user'` matters on a phone: without it Android picks whichever
 * camera the platform prefers, which is often the rear one - no use for
 * proctoring. Sizes are `ideal` hints rather than demands, because an exact
 * size is how a camera that cannot do 320x240 produces an OverconstrainedError
 * instead of simply giving you what it has.
 */
export async function requestCameraStream({ width = 320, height = 240 } = {}) {
  if (!cameraSupported()) {
    const err = new Error('getUserMedia is unavailable');
    // isSecureContext is the specific reason often enough to be worth naming.
    err.code = (typeof window !== 'undefined' && window.isSecureContext === false)
      ? 'INSECURE_CONTEXT'
      : 'UNSUPPORTED';
    throw err;
  }

  return navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: 'user',
      width: { ideal: width },
      height: { ideal: height },
    },
  });
}
