import { io } from 'socket.io-client';

/**
 * Interview-room socket.
 *
 * Two things this now gets right that the previous version did not:
 *
 *  1. The backend origin is passed in by the caller, which reads it from the
 *     access endpoint. The old client used `VITE_API_URL || 'http://localhost:5000'`
 *     — and since the app reaches the API through a same-origin `/api/*`
 *     rewrite, VITE_API_URL is normally unset in production, so every deployed
 *     interview room tried to open a WebSocket to the visitor's own machine.
 *     It never connected, so no signaling was exchanged and both video tiles
 *     stayed black with no audio.
 *
 *  2. The connection carries the room's access token. The namespace rejects a
 *     handshake it cannot attribute to a room and a role.
 */

const FALLBACK_URL = import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL || '';

let socket = null;

export function getInterviewSocket({ url, roomId, token } = {}) {
  // Reuse only when it is the same room; a different room needs a handshake
  // with a different token.
  if (socket && socket.__roomId !== roomId) {
    disconnectInterviewSocket();
  }

  if (!socket) {
    const origin = (url || FALLBACK_URL || window.location.origin).replace(/\/$/, '');
    socket = io(`${origin}/interview`, {
      autoConnect: false,
      // Polling first, then upgrade. Websocket-only fails outright behind
      // proxies that do not pass the upgrade header, and a failed transport is
      // indistinguishable from a dead server to the person in the room.
      transports: ['polling', 'websocket'],
      auth: { token, roomId },
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      timeout: 12_000,
      withCredentials: true,
    });
    socket.__roomId = roomId;
  } else {
    // A refreshed token has to reach the handshake used by the next reconnect.
    socket.auth = { token, roomId };
  }

  return socket;
}

export function disconnectInterviewSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}
