import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Telling the host page where this app has navigated to.
 *
 * The main site mounts this app in an iframe at ai4sees.com/ai4recruit, so every
 * navigation here happens inside that frame and the address bar keeps showing
 * /ai4recruit. Signing in looks like nothing moved, the page cannot be linked to
 * or bookmarked, and a reload always lands back on the landing page.
 *
 * The host cannot fix that on its own. Reading a cross-origin frame's location is
 * forbidden by the same-origin policy and there is no API that relaxes it — the
 * only way the host can know where the frame went is if the frame says so, which
 * is what this does. The host then rewrites its own address bar to match.
 *
 * The handshake is there so a path is never announced to an arbitrary embedder.
 * Assessment, interview and offer URLs are unguessable links rather than
 * authenticated pages, so the path itself is effectively a credential:
 *
 *     frame  ──ready──▶  whoever is embedding   (carries no path)
 *     host   ──host───▶  frame                  (identifies itself by event.origin)
 *     frame  ──route──▶  that one origin        (only after it passes the allowlist)
 *
 * Outside an iframe this does nothing at all, so the standalone deployment is
 * unaffected.
 */

/** Shared with the host's listener; ignore anything not on this channel. */
export const EMBED_CHANNEL = 'ai4recruit-embed';

/**
 * Hosts allowed to learn the current path. Extra origins — a preview
 * deployment of the main site, say — can be added through the environment
 * rather than a code change, comma separated.
 */
const ALLOWED_HOSTS = [
  'https://www.ai4sees.com',
  'https://ai4sees.com',
  ...String(import.meta.env.VITE_EMBED_HOST_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
];

function isAllowedHost(origin) {
  if (ALLOWED_HOSTS.includes(origin)) return true;
  // The main site's dev server, on whichever port Vite picked.
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function useEmbedRouteSync() {
  const { pathname, search, hash } = useLocation();
  // State rather than a ref: the effect below has to fire again the moment the
  // handshake lands, to announce the route the frame is already on.
  const [hostOrigin, setHostOrigin] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return undefined;

    const onMessage = (event) => {
      if (event.data?.channel !== EMBED_CHANNEL || event.data?.type !== 'host') return;
      if (!isAllowedHost(event.origin)) return;
      setHostOrigin(event.origin);
    };

    window.addEventListener('message', onMessage);
    // Announce readiness to whoever is embedding. This message carries nothing,
    // so it is safe to broadcast; the reply is what reveals the host's origin.
    window.parent.postMessage({ channel: EMBED_CHANNEL, type: 'ready' }, '*');

    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!hostOrigin) return;
    // pathname is already relative to the router's basename, which is exactly
    // what the host appends to its own /ai4recruit mount.
    window.parent.postMessage(
      { channel: EMBED_CHANNEL, type: 'route', path: `${pathname}${search}${hash}` },
      hostOrigin,
    );
  }, [hostOrigin, pathname, search, hash]);
}

/** Mounted once inside the router; renders nothing. */
export default function EmbedRouteSync() {
  useEmbedRouteSync();
  return null;
}
