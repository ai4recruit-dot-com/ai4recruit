import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import Editor from '@monaco-editor/react';
import { interviewRoomAPI, errorMessage } from '../../api.js';
import { getToken } from '../../lib/auth.js';
import { getInterviewSocket, disconnectInterviewSocket } from '../../lib/socket.js';
import { LogoMark } from '../../components/ui/index.jsx';
import InterviewLobby from '../../components/candidate/InterviewLobby.jsx';

/*
 * Live interview room.
 *
 * The call used to connect the socket and then show two black tiles with no
 * audio. Four separate faults, all fixed here:
 *
 *  1. The socket dialled `http://localhost:5000` in production, because the app
 *     talks to the API through a same-origin rewrite and so VITE_API_URL is
 *     normally unset. No socket meant no signaling. The backend now reports its
 *     own origin from the access endpoint.
 *
 *  2. Both sides eagerly created a peer on "Start Video", and the offer handler
 *     began with `if (peerRef.current) return` - so the candidate always had a
 *     peer already and dropped every offer it received on the floor.
 *
 *  3. The interviewer sent its offer as soon as it had a camera, whether or not
 *     anyone else was in the room, and a candidate joining later never caused a
 *     new one. Negotiation is now driven by both sides reporting media
 *     readiness, and can be retried.
 *
 *  4. No ICE servers were configured, so anything other than two machines on
 *     one LAN failed to find a path. They are fetched from the API, which knows
 *     the TURN credentials.
 *
 * Negotiation uses RTCPeerConnection directly rather than simple-peer: it needs
 * no Node polyfills under Vite, and the ICE/renegotiation behaviour has to be
 * explicit for any of the above to be debuggable.
 */

const LANGUAGES = ['javascript', 'python', 'java', 'cpp', 'typescript', 'go', 'sql'];

const STARTER = {
  python: '# Live Interview\n# Start coding here...\n',
  javascript: '// Live Interview\n// Start coding here...\n',
  java: '// Live Interview\npublic class Solution {\n    \n}\n',
  cpp: '// Live Interview\n#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n}\n',
  typescript: '// Live Interview\n// Start coding here...\n',
  go: '// Live Interview\npackage main\n\nfunc main() {\n\t\n}\n',
  sql: '-- Live Interview\nSELECT * FROM table;\n',
};

const MEDIA_CONSTRAINTS = {
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

export default function InterviewRoom() {
  // Reached from a private emailed link, so it is never indexable.
  useSeo({ title: "Interview room", description: "Your live technical interview.", noindex: true });

  const { roomId } = useParams();
  const [searchParams] = useSearchParams();
  // Read as a primitive: useSearchParams hands back a fresh object identity on
  // some renders, and using it as an effect dependency would re-run the access
  // check - and re-mint a socket token - for no reason.
  const linkToken = searchParams.get('t') || searchParams.get('token') || '';

  // ── Access ──
  // The role is whatever the server says it is. It used to come from
  // `?role=`, which meant any candidate could promote themselves to
  // interviewer by editing the URL.
  const [access, setAccess] = useState(null);
  const [accessError, setAccessError] = useState(null);
  const [checking, setChecking] = useState(true);

  // ── Room ──
  const [connected, setConnected] = useState(false);
  const [socketError, setSocketError] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [code, setCode] = useState(STARTER.python);
  const [language, setLanguage] = useState('python');
  const [chat, setChat] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [ended, setEnded] = useState(false);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);

  // ── Media ──
  const [mediaState, setMediaState] = useState('idle');   // idle | requesting | live | denied | unavailable
  const [mediaError, setMediaError] = useState(null);
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [remoteStreamOn, setRemoteStreamOn] = useState(false);
  const [remoteMedia, setRemoteMedia] = useState({ audio: true, video: true });
  const [pcState, setPcState] = useState('new');
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [relayWarning, setRelayWarning] = useState(false);
  // The candidate's ready check. UI only: the room has already joined and
  // started media underneath it, exactly as before.
  const [lobbyDone, setLobbyDone] = useState(false);

  const socketRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const iceServersRef = useRef([{ urls: 'stun:stun.l.google.com:19302' }]);
  const pendingIceRef = useRef([]);
  const remoteDescSetRef = useRef(false);
  const selfIdRef = useRef(null);
  const targetIdRef = useRef(null);
  const chatEndRef = useRef(null);
  const suppressCodeEmit = useRef(false);

  const role = access?.role || null;
  const name = access?.name || '';
  const counterpartName =
    access?.interview?.counterpart || (role === 'interviewer' ? 'Candidate' : 'Interviewer');

  // ── 1. Validate the link token ─────────────────────────────────────────
  // Done once, on arrival. No sign-in step: a participant reaching the room
  // from their invitation email has already proved who they are by holding a
  // token minted for this room and this role.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      // The link token, or - when the interviewer opens the room straight from
      // the dashboard - their existing session.
      const token = linkToken || getToken();

      if (!token) {
        setAccessError({
          title: 'This link is missing its access token',
          detail: 'Open the interview from the link in your invitation email. Interview rooms cannot be reached by URL alone.',
        });
        setChecking(false);
        return;
      }

      try {
        const data = await interviewRoomAPI.requestAccess(roomId, token);
        if (cancelled) return;
        setAccess(data);

        try {
          const ice = await interviewRoomAPI.getIceServers(data.socketToken);
          if (cancelled) return;
          if (ice?.iceServers?.length) iceServersRef.current = ice.iceServers;
          if (ice && ice.hasRelay === false) setRelayWarning(true);
        } catch {
          // Public STUN only. The call still works on most networks; the
          // warning below tells the room why it might not.
          setRelayWarning(true);
        }
      } catch (err) {
        if (cancelled) return;
        const status = err?.response?.status;
        setAccessError({
          title:
            status === 410 ? 'This interview was cancelled'
            : err?.response?.data?.expired ? 'This link has expired'
            : 'This interview link is not valid',
          detail: errorMessage(err, 'The link could not be verified. Ask the interviewer to send a new invitation.'),
        });
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();

    return () => { cancelled = true; };
  }, [roomId, linkToken]);

  // ── Peer connection ────────────────────────────────────────────────────
  const attachRemote = useCallback((stream) => {
    remoteStreamRef.current = stream;
    setRemoteStreamOn(true);
    const el = remoteVideoRef.current;
    if (!el) return;
    el.srcObject = stream;
    // Autoplay with sound is blocked unless the page has been interacted with.
    // Rather than silently playing nothing, fall back to a muted start and
    // offer a button to turn sound on.
    el.play().catch(() => {
      el.muted = true;
      el.play().catch(() => {});
      setNeedsUnmute(true);
    });
  }, []);

  const closePeer = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    pendingIceRef.current = [];
    remoteDescSetRef.current = false;
    remoteStreamRef.current = null;
    setRemoteStreamOn(false);
    setPcState('closed');
  }, []);

  /** Builds the connection and puts every local track on it before any offer. */
  const ensurePeer = useCallback(() => {
    if (pcRef.current && pcRef.current.connectionState !== 'closed') return pcRef.current;

    // Replacing a closed connection: the queued ICE candidates and the
    // remote-description flag belong to the old one and would corrupt the new
    // negotiation if carried over.
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
      pendingIceRef.current = [];
      remoteDescSetRef.current = false;
    }

    const pc = new RTCPeerConnection({
      iceServers: iceServersRef.current,
      iceCandidatePoolSize: 4,
    });

    pc.ontrack = (event) => {
      // One stream carries both tracks, so this fires per track - attaching the
      // same stream twice is harmless and simpler than tracking which arrived.
      const [stream] = event.streams;
      if (stream) attachRemote(stream);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && targetIdRef.current) {
        socketRef.current?.emit('webrtc:ice', {
          target: targetIdRef.current,
          candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      setPcState(pc.connectionState);
      // A failed connection is recoverable - ICE can succeed on a second pass,
      // especially once a relay candidate turns up.
      if (pc.connectionState === 'failed') {
        socketRef.current?.emit('webrtc:renegotiate');
      }
    };

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        pc.addTrack(track, localStreamRef.current);
      }
    }

    pcRef.current = pc;
    return pc;
  }, [attachRemote]);

  /** Applies ICE candidates that arrived before the remote description did. */
  const flushPendingIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteDescSetRef.current) return;
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn('[interview] discarding ICE candidate:', err.message);
      }
    }
  }, []);

  // ── 2. Get the camera and microphone ───────────────────────────────────
  // Requested as soon as access is granted rather than behind a button, so both
  // sides are ready to negotiate the moment they are both present.
  const startMedia = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;

    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaState('unavailable');
      setMediaError(
        window.isSecureContext === false
          ? 'Camera access needs a secure connection (https). Open this link over https and try again.'
          : 'This browser does not support camera access. Try Chrome, Edge, Firefox or Safari.'
      );
      return null;
    }

    setMediaState('requesting');
    setMediaError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
      localStreamRef.current = stream;
      setMediaState('live');
      setCamOn(stream.getVideoTracks().some(t => t.enabled));
      setMicOn(stream.getAudioTracks().some(t => t.enabled));

      // Tracks are added to the connection here, not at offer time, so the very
      // first offer already describes both of them.
      const pc = pcRef.current;
      if (pc) {
        for (const track of stream.getTracks()) {
          const sender = pc.getSenders().find(s => s.track?.kind === track.kind);
          if (sender) sender.replaceTrack(track);
          else pc.addTrack(track, stream);
        }
      }

      // Tells the server this side is ready. The server starts negotiation only
      // once both sides have said so - which is what stops an offer being sent
      // into an empty room.
      socketRef.current?.emit('media:ready');
      return stream;
    } catch (err) {
      const denied = err.name === 'NotAllowedError' || err.name === 'SecurityError';
      const missing = err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError';
      setMediaState(denied ? 'denied' : 'unavailable');
      setMediaError(
        denied
          ? 'Camera and microphone access was blocked. Allow it in your browser’s address-bar permissions, then press Retry.'
          : missing
            ? 'No camera or microphone was found. Connect one and press Retry.'
            : `Could not start your camera: ${err.message}`
      );
      return null;
    }
  }, []);

  // Attaching the local preview is its own effect: doing it inside the async
  // getUserMedia call raced with the <video> element mounting, which is one of
  // the ways the tile stayed black even with a working camera.
  useEffect(() => {
    const el = localVideoRef.current;
    const stream = localStreamRef.current;
    if (!el || !stream || mediaState !== 'live') return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => {});
  }, [mediaState]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    const stream = remoteStreamRef.current;
    if (el && stream && el.srcObject !== stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    }
  }, [remoteStreamOn]);

  // ── 3. Socket + signaling ──────────────────────────────────────────────
  useEffect(() => {
    if (!access) return;

    const socket = getInterviewSocket({
      url: access.realtime?.url,
      roomId,
      token: access.socketToken,
    });
    socketRef.current = socket;

    const onConnect = () => {
      setConnected(true);
      setSocketError(null);
      // The room is joined by the handshake itself - the server reads the room
      // and role from the token, so there is nothing to announce and no way to
      // claim a role the token does not carry.
      if (localStreamRef.current) socket.emit('media:ready');
    };

    const onConnectError = (err) => {
      setConnected(false);
      const reason = err?.message || '';
      setSocketError(
        reason === 'TOKEN_EXPIRED' ? 'Your access to this room expired. Reload the page to reconnect.'
        : reason === 'TOKEN_INVALID' || reason === 'NO_TOKEN' ? 'This room rejected the access token. Reopen the link from your invitation email.'
        : 'Cannot reach the interview server. Retrying…'
      );
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    socket.on('disconnect', () => setConnected(false));

    socket.on('room:state', ({ selfId, code: c, language: l, participants: p }) => {
      selfIdRef.current = selfId;
      setCode(c);
      setLanguage(l);
      setParticipants(p);
      const other = p.find(x => x.socketId !== selfId);
      if (other) targetIdRef.current = other.socketId;
    });

    socket.on('participant:joined', ({ socketId, name: n, participants: p }) => {
      setParticipants(p);
      targetIdRef.current = socketId;
      addSystemMsg(`${n} joined`);
      // Re-announce readiness: this side may have had its camera running long
      // before the other participant arrived, and the server needs both
      // signals in hand to start negotiation.
      if (localStreamRef.current) socket.emit('media:ready');
    });

    socket.on('participant:left', ({ name: n, participants: p }) => {
      setParticipants(p);
      addSystemMsg(`${n} left the room`);
      targetIdRef.current = null;
      // Tear the connection down so a rejoin negotiates cleanly instead of
      // reusing a half-dead one.
      closePeer();
    });

    socket.on('media:ready', ({ socketId }) => {
      targetIdRef.current = socketId;
    });

    socket.on('media:state', ({ audio, video }) => setRemoteMedia({ audio, video }));

    // ── The designated initiator creates the offer ──
    socket.on('webrtc:initiate', async ({ target }) => {
      targetIdRef.current = target;
      try {
        const pc = ensurePeer();
        const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
        await pc.setLocalDescription(offer);
        socket.emit('webrtc:offer', { target, offer: pc.localDescription });
      } catch (err) {
        console.error('[interview] offer failed:', err);
      }
    });

    socket.on('webrtc:expect', ({ from }) => { targetIdRef.current = from; });

    socket.on('webrtc:offer', async ({ offer, from }) => {
      targetIdRef.current = from || targetIdRef.current;
      try {
        // A renegotiated offer arrives on a live connection, so the peer is
        // reused rather than refused - the old handler bailed out here, which
        // is why the answer was never sent.
        const pc = ensurePeer();
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        remoteDescSetRef.current = true;
        await flushPendingIce();

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc:answer', { target: targetIdRef.current, answer: pc.localDescription });
      } catch (err) {
        console.error('[interview] answer failed:', err);
      }
    });

    socket.on('webrtc:answer', async ({ answer }) => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        remoteDescSetRef.current = true;
        await flushPendingIce();
      } catch (err) {
        console.error('[interview] setRemoteDescription failed:', err);
      }
    });

    socket.on('webrtc:ice', async ({ candidate }) => {
      if (!candidate) return;
      const parsed = new RTCIceCandidate(candidate);
      // Candidates can outrun the description they belong to; queue rather
      // than throw them away.
      if (!pcRef.current || !remoteDescSetRef.current) {
        pendingIceRef.current.push(parsed);
        return;
      }
      try {
        await pcRef.current.addIceCandidate(parsed);
      } catch (err) {
        console.warn('[interview] ICE candidate rejected:', err.message);
      }
    });

    socket.on('code:update', ({ code: c, language: l }) => {
      suppressCodeEmit.current = true;
      setCode(c);
      if (l) setLanguage(l);
    });

    socket.on('language:update', ({ language: l, code: c }) => {
      suppressCodeEmit.current = true;
      setLanguage(l);
      setCode(c ?? STARTER[l] ?? '');
    });

    socket.on('chat:message', (msg) => setChat(prev => [...prev, msg]));
    socket.on('interview:ended', () => setEnded(true));

    socket.connect();

    // Ask for the camera as soon as the room is live. The peer object is built
    // first so the tracks have somewhere to go.
    ensurePeer();
    startMedia();

    return () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      closePeer();
      localStreamRef.current?.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
      disconnectInterviewSocket();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access, roomId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat]);

  function addSystemMsg(text) {
    setChat(prev => [...prev, { sender: 'system', text, ts: Date.now() }]);
  }

  // ── Controls ───────────────────────────────────────────────────────────
  function handleCodeChange(val) {
    if (suppressCodeEmit.current) { suppressCodeEmit.current = false; return; }
    const next = val || '';
    setCode(next);
    socketRef.current?.emit('code:change', { code: next, language });
  }

  function handleLangChange(lang) {
    setLanguage(lang);
    const next = STARTER[lang] || '';
    setCode(next);
    socketRef.current?.emit('language:change', { language: lang, code: next });
  }

  function sendChat(e) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    // The server stamps the sender from the verified token, so no name is sent.
    socketRef.current?.emit('chat:message', { text: chatInput });
    setChatInput('');
  }

  // Mute and camera-off toggle the tracks, and are reported to the other side
  // so a silent participant reads as muted rather than broken. These no longer
  // share state with "has media started", which previously turned the camera
  // button back into a Start Video button and re-requested the whole stream.
  function toggleMic() {
    const tracks = localStreamRef.current?.getAudioTracks() || [];
    const next = !micOn;
    tracks.forEach(t => { t.enabled = next; });
    setMicOn(next);
    socketRef.current?.emit('media:state', { audio: next, video: camOn });
  }

  function toggleCam() {
    const tracks = localStreamRef.current?.getVideoTracks() || [];
    const next = !camOn;
    tracks.forEach(t => { t.enabled = next; });
    setCamOn(next);
    socketRef.current?.emit('media:state', { audio: micOn, video: next });
  }

  function unmuteRemote() {
    const el = remoteVideoRef.current;
    if (!el) return;
    el.muted = false;
    el.play().then(() => setNeedsUnmute(false)).catch(() => {});
  }

  function reconnectCall() {
    closePeer();
    ensurePeer();
    if (localStreamRef.current) socketRef.current?.emit('media:ready');
    socketRef.current?.emit('webrtc:renegotiate');
  }

  function endInterview() {
    if (role === 'interviewer') socketRef.current?.emit('interviewer:end');
    setEnded(true);
  }

  // ── Gate screens ───────────────────────────────────────────────────────
  if (checking) {
    return (
      <div className="min-h-screen bg-ink-900 flex items-center justify-center text-white">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-cobalt-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-ink-400 text-sm">Verifying your interview link…</p>
        </div>
      </div>
    );
  }

  if (accessError) {
    return (
      <div className="min-h-screen bg-ink-900 flex items-center justify-center px-4 text-white">
        <div className="max-w-md text-center">
          <div className="w-12 h-12 rounded-xl bg-red-900/40 border border-red-800 flex items-center justify-center mx-auto mb-5 text-2xl">🔒</div>
          <h1 className="text-xl font-bold mb-2">{accessError.title}</h1>
          <p className="text-ink-400 text-sm leading-relaxed">{accessError.detail}</p>
          <p className="text-ink-600 text-xs mt-6 font-mono break-all">Room {roomId}</p>
        </div>
      </div>
    );
  }

  if (ended) {
    return (
      <div className="min-h-screen bg-ink-900 flex items-center justify-center text-white">
        <div className="text-center">
          <div className="text-5xl mb-4">✓</div>
          <h2 className="text-2xl font-bold mb-2">Interview Ended</h2>
          <p className="text-ink-400">Thank you for participating. You may close this tab.</p>
          {role === 'interviewer' && notes && (
            <div className="mt-6 text-left bg-ink-800 rounded-xl p-4 max-w-md mx-auto">
              <p className="text-xs text-ink-500 mb-2 font-semibold uppercase tracking-wide">Your Notes</p>
              <p className="text-ink-300 text-sm whitespace-pre-wrap">{notes}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const callLive = pcState === 'connected';
  const waitingForOther = participants.length < 2;

  return (
    <div className="h-screen flex flex-col bg-ink-900 overflow-hidden text-white">
      {role !== 'interviewer' && !lobbyDone && (
        <InterviewLobby
          stream={localStreamRef.current}
          mediaState={mediaState}
          mediaError={mediaError}
          onRetryMedia={startMedia}
          micOn={micOn}
          camOn={camOn}
          connected={connected}
          counterpartName={counterpartName}
          onJoin={() => setLobbyDone(true)}
        />
      )}
      {/* Header */}
      <header className="bg-ink-800 border-b border-ink-700 px-4 py-2 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {/* The one AI4RECRUIT logo, as everywhere else. This was the last place
              in the app still drawing its own logo - a cobalt box with an "A"
              in it. */}
          <LogoMark className="h-7 flex-shrink-0" alt="" />
          <span className="text-sm font-semibold whitespace-nowrap">Live Interview</span>
          <span className="text-ink-500 text-xs">·</span>
          <span className="text-xs text-ink-400 font-mono truncate">{roomId}</span>
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${connected ? 'bg-green-500' : 'bg-red-500'}`}
            title={connected ? 'Connected to room' : 'Disconnected'}
          />
          <span className={`text-[10px] px-1.5 py-0.5 rounded flex-shrink-0 ${
            callLive ? 'bg-green-900 text-green-300'
            : pcState === 'connecting' || pcState === 'checking' ? 'bg-amber-900 text-amber-300'
            : 'bg-ink-700 text-ink-400'
          }`}>
            {callLive ? 'call live' : pcState === 'failed' ? 'call failed' : waitingForOther ? 'waiting' : 'connecting'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1 mr-2">
            {participants.map(p => (
              <span
                key={p.socketId}
                className={`text-xs px-2 py-0.5 rounded-full ${p.role === 'interviewer' ? 'bg-cobalt-900 text-cobalt-300' : 'bg-green-900 text-green-300'}`}
              >
                {p.name}
              </span>
            ))}
          </div>

          <select
            value={language}
            onChange={e => handleLangChange(e.target.value)}
            className="bg-ink-700 text-ink-200 text-xs border border-ink-600 rounded px-2 py-1 focus:outline-none"
          >
            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
          </select>

          {mediaState === 'live' ? (
            <div className="flex gap-1">
              <button
                onClick={toggleMic}
                className={`text-xs px-2 py-1.5 rounded ${micOn ? 'bg-ink-600 hover:bg-ink-500' : 'bg-red-700'}`}
                title={micOn ? 'Mute microphone' : 'Unmute microphone'}
              >
                {micOn ? '🎤' : '🔇'}
              </button>
              <button
                onClick={toggleCam}
                className={`text-xs px-2 py-1.5 rounded ${camOn ? 'bg-ink-600 hover:bg-ink-500' : 'bg-red-700'}`}
                title={camOn ? 'Turn camera off' : 'Turn camera on'}
              >
                {camOn ? '📹' : '🚫'}
              </button>
            </div>
          ) : (
            <button
              onClick={startMedia}
              disabled={mediaState === 'requesting'}
              className="text-xs bg-cobalt-600 hover:bg-cobalt-700 disabled:opacity-60 px-3 py-1.5 rounded font-medium transition-colors"
            >
              {mediaState === 'requesting' ? 'Starting…' : mediaState === 'idle' ? 'Start Video' : 'Retry Camera'}
            </button>
          )}

          {role === 'interviewer' && (
            <button onClick={() => setShowNotes(n => !n)} className="text-xs bg-ink-600 hover:bg-ink-500 px-3 py-1.5 rounded transition-colors">
              Notes
            </button>
          )}
          {role === 'interviewer' && (
            <button onClick={endInterview} className="text-xs bg-red-600 hover:bg-red-700 px-3 py-1.5 rounded font-medium transition-colors">
              End Interview
            </button>
          )}
        </div>
      </header>

      {/* Diagnostics - say what is wrong instead of showing a black rectangle */}
      {(socketError || mediaError || (pcState === 'failed') || relayWarning) && (
        <div className="flex-shrink-0 px-4 py-2 bg-amber-950/60 border-b border-amber-900 text-xs text-amber-200 space-y-1">
          {socketError && <p>⚠ {socketError}</p>}
          {mediaError && (
            <p>
              ⚠ {mediaError}{' '}
              <button onClick={startMedia} className="underline font-semibold">Retry</button>
            </p>
          )}
          {pcState === 'failed' && (
            <p>
              ⚠ The video connection could not be established.{' '}
              <button onClick={reconnectCall} className="underline font-semibold">Try again</button>
            </p>
          )}
          {relayWarning && !mediaError && (
            <p className="text-amber-300/70">
              No TURN relay is configured, so video may fail on restrictive networks. Set TURN_URLS on the API to fix this.
            </p>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-hidden">
          <Editor
            height="100%"
            language={language}
            value={code}
            onChange={handleCodeChange}
            theme="vs-dark"
            options={{
              fontSize: 13,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              lineNumbers: 'on',
              automaticLayout: true,
              tabSize: 2,
            }}
          />
        </div>

        {/* Right sidebar - video, notes, chat */}
        <div className="w-72 flex-shrink-0 bg-ink-800 border-l border-ink-700 flex flex-col">
          <div className="p-3 border-b border-ink-700 space-y-2">
            {/* Remote */}
            <div className="relative bg-ink-900 rounded-lg overflow-hidden" style={{ aspectRatio: '16/9' }}>
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
              {!remoteStreamOn && (
                <div className="absolute inset-0 flex items-center justify-center px-3">
                  <p className="text-ink-500 text-xs text-center leading-relaxed">
                    {waitingForOther
                      ? `Waiting for ${counterpartName} to join…`
                      : mediaState !== 'live'
                        ? 'Start your camera to connect the call'
                        : 'Connecting video…'}
                  </p>
                </div>
              )}
              {remoteStreamOn && !remoteMedia.video && (
                <div className="absolute inset-0 flex items-center justify-center bg-ink-900">
                  <p className="text-ink-500 text-xs">{counterpartName}&rsquo;s camera is off</p>
                </div>
              )}
              {needsUnmute && (
                <button
                  onClick={unmuteRemote}
                  className="absolute inset-x-2 bottom-2 bg-cobalt-600 hover:bg-cobalt-700 text-white text-xs py-1.5 rounded font-semibold"
                >
                  🔊 Tap to enable sound
                </button>
              )}
              <span className="absolute top-1 left-2 text-[10px] text-ink-300 bg-ink-900/70 px-1.5 py-0.5 rounded">
                {counterpartName}
                {remoteStreamOn && !remoteMedia.audio && ' · muted'}
              </span>
            </div>

            {/* Local */}
            <div className="relative bg-ink-900 rounded-lg overflow-hidden" style={{ aspectRatio: '16/9' }}>
              {/* Muted by design - playing your own microphone back is a feedback loop. */}
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
              {(mediaState !== 'live' || !camOn) && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-ink-500 text-xs">
                    {mediaState === 'requesting' ? 'Starting camera…' : !camOn ? 'Camera off' : 'Camera not started'}
                  </p>
                </div>
              )}
              <span className="absolute top-1 left-2 text-[10px] text-ink-300 bg-ink-900/70 px-1.5 py-0.5 rounded">
                You ({name}){!micOn && ' · muted'}
              </span>
            </div>
          </div>

          {showNotes && role === 'interviewer' && (
            <div className="p-3 border-b border-ink-700">
              <p className="text-xs text-ink-500 mb-1 font-semibold uppercase tracking-wide">Private Notes</p>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Notes visible only to you…"
                className="w-full bg-ink-900 text-ink-300 text-xs rounded p-2 border border-ink-700 resize-none focus:outline-none focus:border-cobalt-500"
                rows={4}
              />
            </div>
          )}

          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {chat.length === 0 && (
                <p className="text-ink-600 text-xs text-center mt-4">Chat messages appear here</p>
              )}
              {chat.map((msg, i) => (
                <div key={i} className={msg.sender === 'system' ? 'text-center' : ''}>
                  {msg.sender === 'system' ? (
                    <span className="text-xs text-ink-600">{msg.text}</span>
                  ) : (
                    <div className={`text-xs rounded-lg px-3 py-2 max-w-full break-words ${msg.sender === name ? 'bg-cobalt-700 text-white ml-4' : 'bg-ink-700 text-ink-200 mr-4'}`}>
                      <p className="text-ink-400 text-[10px] mb-0.5">{msg.sender}</p>
                      {msg.text}
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            <form onSubmit={sendChat} className="p-3 border-t border-ink-700 flex gap-2">
              <input
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                placeholder="Message…"
                className="flex-1 bg-ink-900 text-ink-200 text-xs border border-ink-700 rounded px-2 py-1.5 focus:outline-none focus:border-cobalt-500"
              />
              <button type="submit" className="text-xs bg-cobalt-600 hover:bg-cobalt-700 px-2 py-1.5 rounded transition-colors">→</button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
