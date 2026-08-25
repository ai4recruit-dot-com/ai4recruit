// Real-time interview room: shared code editor, chat, and WebRTC signaling.
// Each room is one live interview session (one interviewer + one candidate).
//
// Two things were wrong here before, and the second is why nobody could see or
// hear anybody:
//
//  1. There was no authentication at all. `join` took the room id, role and
//     name straight from the client, so anyone holding a room id could join as
//     the interviewer. The handshake now carries the same token the emailed
//     link carries, and the role is read from it.
//
//  2. Signaling was broadcast to the room and fired blind. The interviewer sent
//     its offer the moment it got a camera, whether or not anyone was there to
//     answer, and a late-joining candidate never triggered a new one — so the
//     offer went into an empty room and the call never formed. Offers are now
//     addressed to a specific socket and driven by a readiness handshake.

import { requireInterviewToken } from '../middleware/auth.js';

// roomId → { code, language, participants: Map<socketId, Participant>, cleanupTimer }
const rooms = new Map();

const EMPTY_ROOM_TTL = 30 * 60 * 1000;
const MAX_CODE_LENGTH = 200_000;
const MAX_CHAT_LENGTH = 2_000;

const STARTER_CODE = '# Welcome to the live interview\n# Start coding here...\n';

function getOrCreateRoom(roomId) {
  let room = rooms.get(roomId);
  if (!room) {
    room = { code: STARTER_CODE, language: 'python', participants: new Map(), cleanupTimer: null };
    rooms.set(roomId, room);
  }
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  return room;
}

/** What the client is told about each participant — never the token. */
function publicParticipant(socketId, p) {
  return { socketId, role: p.role, name: p.name, mediaReady: !!p.mediaReady };
}

function roster(room) {
  return [...room.participants.entries()].map(([id, p]) => publicParticipant(id, p));
}

/**
 * The other participant in the room. With two parties this is unambiguous, and
 * being explicit about the target is what lets signaling be addressed rather
 * than broadcast.
 */
function counterpart(room, socketId) {
  for (const [id, p] of room.participants) {
    if (id !== socketId) return { socketId: id, ...p };
  }
  return null;
}

export function registerInterviewSockets(io) {
  const nsp = io.of('/interview');

  // ── Handshake authentication ───────────────────────────────────────────
  // A connection that cannot prove which room and role it belongs to is
  // rejected before it can emit anything.
  nsp.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const roomId = socket.handshake.auth?.roomId || socket.handshake.query?.roomId;

    if (!token) return next(new Error('NO_TOKEN'));
    if (!roomId) return next(new Error('NO_ROOM'));

    try {
      const payload = requireInterviewToken(token, String(roomId));
      socket.data = {
        roomId: payload.roomId,
        role: payload.participantRole,
        name: payload.name || payload.participantRole,
        email: payload.email || null,
        interviewId: payload.interviewId || null,
        mediaReady: false,
      };
      next();
    } catch (err) {
      next(new Error(err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID'));
    }
  });

  nsp.on('connection', (socket) => {
    const { roomId, role, name } = socket.data;

    socket.join(roomId);
    const room = getOrCreateRoom(roomId);

    // One socket per role. A reconnect or a second tab replaces the old
    // connection rather than producing a three-way room that breaks the
    // two-party peer assumption below.
    for (const [id, p] of room.participants) {
      if (p.role === role && id !== socket.id) {
        room.participants.delete(id);
        nsp.sockets.get(id)?.disconnect(true);
      }
    }

    room.participants.set(socket.id, { role, name, mediaReady: false });

    // State for the joiner, including its own socket id so it can address the
    // other side directly.
    socket.emit('room:state', {
      selfId: socket.id,
      role,
      name,
      code: room.code,
      language: room.language,
      participants: roster(room),
    });

    socket.to(roomId).emit('participant:joined', {
      ...publicParticipant(socket.id, room.participants.get(socket.id)),
      participants: roster(room),
    });

    console.log(`[interview] ${name} (${role}) joined room ${roomId} — ${room.participants.size} present`);

    // ── Media readiness ──────────────────────────────────────────────────
    // The trigger for negotiation. Each side announces when it has a local
    // stream; the interviewer creates the offer only once both are ready, which
    // is what stops the offer being sent into an empty room.
    socket.on('media:ready', () => {
      const me = room.participants.get(socket.id);
      if (!me) return;
      me.mediaReady = true;
      socket.data.mediaReady = true;

      const other = counterpart(room, socket.id);
      socket.to(roomId).emit('media:ready', { socketId: socket.id, role, name });

      if (other?.mediaReady) {
        // Whoever is the interviewer initiates, so both sides never offer at
        // once. Told explicitly who to offer to.
        const initiatorId = role === 'interviewer' ? socket.id : other.socketId;
        const receiverId = initiatorId === socket.id ? other.socketId : socket.id;
        nsp.to(initiatorId).emit('webrtc:initiate', { target: receiverId });
        nsp.to(receiverId).emit('webrtc:expect', { from: initiatorId });
      }
    });

    // ── WebRTC signaling ─────────────────────────────────────────────────
    // Addressed to one socket. Broadcasting worked by accident with exactly two
    // participants and broke the moment a reconnect left a stale peer behind.
    const relay = (event) => ({ target, ...rest }) => {
      const to = target || counterpart(room, socket.id)?.socketId;
      if (!to) return;
      nsp.to(to).emit(event, { ...rest, from: socket.id });
    };

    socket.on('webrtc:offer', relay('webrtc:offer'));
    socket.on('webrtc:answer', relay('webrtc:answer'));
    socket.on('webrtc:ice', relay('webrtc:ice'));

    // Lets a peer ask for a fresh offer after a failed or dropped connection,
    // instead of the room sitting there permanently black.
    socket.on('webrtc:renegotiate', () => {
      const other = counterpart(room, socket.id);
      if (!other?.mediaReady) return;
      const initiatorId = role === 'interviewer' ? socket.id : other.socketId;
      const receiverId = initiatorId === socket.id ? other.socketId : socket.id;
      nsp.to(initiatorId).emit('webrtc:initiate', { target: receiverId, renegotiate: true });
      nsp.to(receiverId).emit('webrtc:expect', { from: initiatorId, renegotiate: true });
    });

    // Surfaces mute / camera-off on the other side, so a silent participant
    // reads as muted rather than broken.
    socket.on('media:state', ({ audio, video }) => {
      socket.to(roomId).emit('media:state', {
        socketId: socket.id, role, audio: !!audio, video: !!video,
      });
    });

    // ── Shared editor ────────────────────────────────────────────────────
    socket.on('code:change', ({ code, language }) => {
      if (typeof code !== 'string' || code.length > MAX_CODE_LENGTH) return;
      room.code = code;
      if (typeof language === 'string') room.language = language;
      socket.to(roomId).emit('code:update', { code, language: room.language });
    });

    socket.on('language:change', ({ language, code }) => {
      if (typeof language !== 'string') return;
      room.language = language;
      if (typeof code === 'string' && code.length <= MAX_CODE_LENGTH) room.code = code;
      socket.to(roomId).emit('language:update', { language, code: room.code });
    });

    // ── Chat ─────────────────────────────────────────────────────────────
    // The sender name comes from the verified token, not from the message, so
    // nobody can post as the other participant.
    socket.on('chat:message', ({ text }) => {
      const body = String(text || '').trim().slice(0, MAX_CHAT_LENGTH);
      if (!body) return;
      nsp.to(roomId).emit('chat:message', { sender: name, role, text: body, ts: Date.now() });
    });

    // ── Interviewer-only controls ────────────────────────────────────────
    socket.on('interviewer:note', ({ note }) => {
      if (role !== 'interviewer') return;
      // Private by design: echoed to the sender only, never into the room.
      socket.emit('interviewer:note:saved', { note, ts: Date.now() });
    });

    socket.on('interviewer:end', () => {
      if (role !== 'interviewer') return;
      nsp.to(roomId).emit('interview:ended', { by: name });
      const closing = rooms.get(roomId);
      if (closing?.cleanupTimer) clearTimeout(closing.cleanupTimer);
      rooms.delete(roomId);
    });

    // ── Disconnect ───────────────────────────────────────────────────────
    socket.on('disconnect', (reason) => {
      const current = rooms.get(roomId);
      if (!current) return;

      current.participants.delete(socket.id);
      socket.to(roomId).emit('participant:left', {
        socketId: socket.id, role, name, participants: roster(current),
      });
      console.log(`[interview] ${name} (${role}) left room ${roomId} — ${reason}`);

      if (current.participants.size === 0) {
        // The code in the room is the artefact of the interview, so an empty
        // room is held briefly in case someone reconnects, then dropped.
        current.cleanupTimer = setTimeout(() => {
          if (rooms.get(roomId)?.participants.size === 0) rooms.delete(roomId);
        }, EMPTY_ROOM_TTL);
        current.cleanupTimer.unref?.();
      }
    });
  });
}
