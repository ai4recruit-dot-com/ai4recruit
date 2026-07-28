// Real-time interview room: shared code editor + WebRTC signaling
// Each room = one live interview session (interviewer + candidate)

// In-memory room state (resets on server restart — fine for live sessions)
const rooms = new Map();
// roomId → { code, language, participants: Map<socketId, { role, name }> }

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      code: '# Welcome to the live interview\n# Start coding here...\n',
      language: 'python',
      participants: new Map(),
    });
  }
  return rooms.get(roomId);
}

export function registerInterviewSockets(io) {
  const nsp = io.of('/interview');

  nsp.on('connection', (socket) => {
    let currentRoom = null;
    let currentRole = null;

    // ── Join room ──
    socket.on('join', ({ roomId, role, name }) => {
      if (!roomId || !role) return;

      currentRoom = roomId;
      currentRole = role;
      socket.join(roomId);

      const room = getOrCreateRoom(roomId);
      room.participants.set(socket.id, { role, name: name || role });

      // Send current room state to the new joiner
      socket.emit('room:state', {
        code: room.code,
        language: room.language,
        participants: [...room.participants.values()],
      });

      // Notify others
      socket.to(roomId).emit('participant:joined', {
        role,
        name: name || role,
        count: room.participants.size,
      });

      console.log(`[interview] ${name}(${role}) joined room ${roomId}`);
    });

    // ── Code change (shared editor) ──
    socket.on('code:change', ({ roomId, code, language }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.code = code;
      if (language) room.language = language;
      // Broadcast to everyone EXCEPT sender
      socket.to(roomId).emit('code:update', { code, language: room.language });
    });

    // ── Language change ──
    socket.on('language:change', ({ roomId, language }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.language = language;
      socket.to(roomId).emit('language:update', { language });
    });

    // ── Chat message ──
    socket.on('chat:message', ({ roomId, text, sender }) => {
      if (!text?.trim()) return;
      nsp.to(roomId).emit('chat:message', {
        sender,
        text: text.trim(),
        ts: Date.now(),
      });
    });

    // ── WebRTC signaling ──
    // Interviewer creates offer → sends to candidate
    socket.on('webrtc:offer', ({ roomId, offer }) => {
      socket.to(roomId).emit('webrtc:offer', { offer });
    });

    // Candidate answers
    socket.on('webrtc:answer', ({ roomId, answer }) => {
      socket.to(roomId).emit('webrtc:answer', { answer });
    });

    // ICE candidates exchange
    socket.on('webrtc:ice', ({ roomId, candidate }) => {
      socket.to(roomId).emit('webrtc:ice', { candidate });
    });

    // ── Interviewer controls ──
    socket.on('interviewer:note', ({ roomId, note }) => {
      // Private note — only sent back to the interviewer's socket, not broadcast
      socket.emit('interviewer:note:saved', { note, ts: Date.now() });
    });

    socket.on('interviewer:end', ({ roomId }) => {
      nsp.to(roomId).emit('interview:ended');
      rooms.delete(roomId);
    });

    // ── Disconnect ──
    socket.on('disconnect', () => {
      if (!currentRoom) return;
      const room = rooms.get(currentRoom);
      if (room) {
        room.participants.delete(socket.id);
        socket.to(currentRoom).emit('participant:left', {
          role: currentRole,
          count: room.participants.size,
        });
        if (room.participants.size === 0) {
          // Clean up empty rooms after 30min
          setTimeout(() => {
            if (rooms.get(currentRoom)?.participants.size === 0) {
              rooms.delete(currentRoom);
            }
          }, 30 * 60 * 1000);
        }
      }
    });
  });
}
