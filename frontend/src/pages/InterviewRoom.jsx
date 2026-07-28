import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import SimplePeer from 'simple-peer';
import { getInterviewSocket, disconnectInterviewSocket } from '../lib/socket.js';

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

export default function InterviewRoom() {
  const { roomId } = useParams();
  const [searchParams] = useSearchParams();
  const role = searchParams.get('role') || 'candidate';
  const name = searchParams.get('name') || role;

  const [connected, setConnected] = useState(false);
  const [participants, setParticipants] = useState([]);
  const [code, setCode] = useState(STARTER.python);
  const [language, setLanguage] = useState('python');
  const [chat, setChat] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [videoOn, setVideoOn] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [ended, setEnded] = useState(false);
  const [peerConnected, setPeerConnected] = useState(false);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);

  const socketRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const chatEndRef = useRef(null);
  const isRemoteChange = useRef(false);

  // ── Socket setup ──
  useEffect(() => {
    const socket = getInterviewSocket();
    socketRef.current = socket;
    socket.connect();

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('join', { roomId, role, name });
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('room:state', ({ code: c, language: l, participants: p }) => {
      setCode(c);
      setLanguage(l);
      setParticipants(p);
    });

    socket.on('participant:joined', ({ role: r, name: n, count }) => {
      setParticipants(prev => [...prev.filter(p => p.name !== n), { role: r, name: n }]);
      addSystemMsg(`${n} joined`);
    });

    socket.on('participant:left', ({ role: r, count }) => {
      setParticipants(prev => prev.filter(p => p.role !== r));
      addSystemMsg(`${r} left the room`);
    });

    socket.on('code:update', ({ code: c, language: l }) => {
      isRemoteChange.current = true;
      setCode(c);
      if (l) setLanguage(l);
    });

    socket.on('language:update', ({ language: l }) => {
      setLanguage(l);
      setCode(STARTER[l] || '');
    });

    socket.on('chat:message', (msg) => {
      setChat(prev => [...prev, msg]);
    });

    socket.on('interview:ended', () => setEnded(true));

    // WebRTC signaling
    socket.on('webrtc:offer', async ({ offer }) => {
      if (peerRef.current) return;
      const peer = createPeer(false);
      peerRef.current = peer;
      peer.signal(offer);
    });

    socket.on('webrtc:answer', ({ answer }) => {
      peerRef.current?.signal(answer);
    });

    socket.on('webrtc:ice', ({ candidate }) => {
      peerRef.current?.signal(candidate);
    });

    return () => {
      peerRef.current?.destroy();
      localStreamRef.current?.getTracks().forEach(t => t.stop());
      disconnectInterviewSocket();
    };
  }, [roomId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat]);

  function addSystemMsg(text) {
    setChat(prev => [...prev, { sender: 'system', text, ts: Date.now() }]);
  }

  // ── Code changes ──
  function handleCodeChange(val) {
    if (isRemoteChange.current) { isRemoteChange.current = false; return; }
    const newCode = val || '';
    setCode(newCode);
    socketRef.current?.emit('code:change', { roomId, code: newCode, language });
  }

  function handleLangChange(lang) {
    setLanguage(lang);
    const newCode = STARTER[lang] || '';
    setCode(newCode);
    socketRef.current?.emit('language:change', { roomId, language: lang });
  }

  // ── Chat ──
  function sendChat(e) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    socketRef.current?.emit('chat:message', { roomId, text: chatInput, sender: name });
    setChatInput('');
  }

  // ── WebRTC ──
  function createPeer(initiator) {
    const peer = new SimplePeer({
      initiator,
      trickle: true,
      stream: localStreamRef.current || undefined,
    });

    peer.on('signal', (data) => {
      if (data.type === 'offer') {
        socketRef.current?.emit('webrtc:offer', { roomId, offer: data });
      } else if (data.type === 'answer') {
        socketRef.current?.emit('webrtc:answer', { roomId, answer: data });
      } else {
        socketRef.current?.emit('webrtc:ice', { roomId, candidate: data });
      }
    });

    peer.on('stream', (remoteStream) => {
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
        remoteVideoRef.current.play().catch(() => {});
      }
      setPeerConnected(true);
    });

    peer.on('connect', () => setPeerConnected(true));
    peer.on('close', () => setPeerConnected(false));
    peer.on('error', (err) => console.error('WebRTC error:', err));

    return peer;
  }

  async function startVideo() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        localVideoRef.current.play().catch(() => {});
      }
      setVideoOn(true);

      // Interviewer initiates the peer connection
      if (role === 'interviewer' && !peerRef.current) {
        const peer = createPeer(true);
        peerRef.current = peer;
      } else if (role === 'candidate' && !peerRef.current) {
        const peer = createPeer(false);
        peerRef.current = peer;
      } else if (peerRef.current) {
        peerRef.current.addStream(stream);
      }
    } catch (err) {
      alert('Camera/mic access denied. Please allow permissions in browser settings.');
    }
  }

  function toggleAudio() {
    localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = !t.enabled; });
    setAudioOn(a => !a);
  }

  function toggleVideo() {
    localStreamRef.current?.getVideoTracks().forEach(t => { t.enabled = !t.enabled; });
    setVideoOn(v => !v);
  }

  function endInterview() {
    if (role === 'interviewer') {
      socketRef.current?.emit('interviewer:end', { roomId });
    }
    setEnded(true);
  }

  // ── Ended screen ──
  if (ended) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-center text-white">
          <div className="text-5xl mb-4">✓</div>
          <h2 className="text-2xl font-bold mb-2">Interview Ended</h2>
          <p className="text-gray-400">Thank you for participating. You may close this tab.</p>
          {role === 'interviewer' && notes && (
            <div className="mt-6 text-left bg-gray-800 rounded-xl p-4 max-w-md mx-auto">
              <p className="text-xs text-gray-500 mb-2 font-semibold uppercase tracking-wide">Your Notes</p>
              <p className="text-gray-300 text-sm whitespace-pre-wrap">{notes}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-gray-900 overflow-hidden text-white">
      {/* Header */}
      <header className="bg-gray-800 border-b border-gray-700 px-4 py-2 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 bg-blue-600 rounded-lg flex items-center justify-center text-xs font-bold">A</div>
          <span className="text-sm font-semibold">Live Interview</span>
          <span className="text-gray-500 text-xs">·</span>
          <span className="text-xs text-gray-400 font-mono">{roomId}</span>
          <span className={`w-2 h-2 rounded-full ${connected ? 'bg-green-500' : 'bg-red-500'}`} title={connected ? 'Connected' : 'Disconnected'} />
        </div>

        <div className="flex items-center gap-2">
          {/* Participants */}
          <div className="flex items-center gap-1 mr-2">
            {participants.map((p, i) => (
              <span key={i} className={`text-xs px-2 py-0.5 rounded-full ${p.role === 'interviewer' ? 'bg-blue-900 text-blue-300' : 'bg-green-900 text-green-300'}`}>
                {p.name}
              </span>
            ))}
          </div>

          {/* Language */}
          <select
            value={language}
            onChange={e => handleLangChange(e.target.value)}
            className="bg-gray-700 text-gray-200 text-xs border border-gray-600 rounded px-2 py-1 focus:outline-none"
          >
            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
          </select>

          {/* Video controls */}
          {!videoOn ? (
            <button onClick={startVideo} className="text-xs bg-blue-600 hover:bg-blue-700 px-3 py-1.5 rounded font-medium transition-colors">
              Start Video
            </button>
          ) : (
            <div className="flex gap-1">
              <button onClick={toggleAudio} className={`text-xs px-2 py-1.5 rounded ${audioOn ? 'bg-gray-600' : 'bg-red-700'}`} title={audioOn ? 'Mute' : 'Unmute'}>
                {audioOn ? '🎤' : '🔇'}
              </button>
              <button onClick={toggleVideo} className={`text-xs px-2 py-1.5 rounded ${videoOn ? 'bg-gray-600' : 'bg-red-700'}`} title="Toggle camera">
                📹
              </button>
            </div>
          )}

          {role === 'interviewer' && (
            <button onClick={() => setShowNotes(n => !n)} className="text-xs bg-gray-600 hover:bg-gray-500 px-3 py-1.5 rounded transition-colors">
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

      {/* Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Code editor — takes most space */}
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

        {/* Right sidebar — video + chat + notes */}
        <div className="w-72 flex-shrink-0 bg-gray-800 border-l border-gray-700 flex flex-col">
          {/* Video panels */}
          <div className="p-3 border-b border-gray-700 space-y-2">
            <div className="relative bg-gray-900 rounded-lg overflow-hidden" style={{ aspectRatio: '16/9' }}>
              <video ref={remoteVideoRef} autoPlay playsInline muted={false} className="w-full h-full object-cover" />
              {!peerConnected && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-gray-600 text-xs text-center">
                    {videoOn ? 'Waiting for other participant...' : 'Start video to connect'}
                  </p>
                </div>
              )}
              <span className="absolute bottom-1 left-2 text-xs text-gray-400">
                {role === 'interviewer' ? 'Candidate' : 'Interviewer'}
              </span>
            </div>
            <div className="relative bg-gray-900 rounded-lg overflow-hidden" style={{ aspectRatio: '16/9' }}>
              <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
              {!videoOn && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-gray-600 text-xs">Camera off</p>
                </div>
              )}
              <span className="absolute bottom-1 left-2 text-xs text-gray-400">You ({name})</span>
            </div>
          </div>

          {/* Interviewer notes panel */}
          {showNotes && role === 'interviewer' && (
            <div className="p-3 border-b border-gray-700">
              <p className="text-xs text-gray-500 mb-1 font-semibold uppercase tracking-wide">Private Notes</p>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Notes visible only to you..."
                className="w-full bg-gray-900 text-gray-300 text-xs rounded p-2 border border-gray-700 resize-none focus:outline-none focus:border-blue-500"
                rows={4}
              />
            </div>
          )}

          {/* Chat */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {chat.length === 0 && (
                <p className="text-gray-600 text-xs text-center mt-4">Chat messages appear here</p>
              )}
              {chat.map((msg, i) => (
                <div key={i} className={msg.sender === 'system' ? 'text-center' : ''}>
                  {msg.sender === 'system' ? (
                    <span className="text-xs text-gray-600">{msg.text}</span>
                  ) : (
                    <div className={`text-xs rounded-lg px-3 py-2 max-w-full break-words ${msg.sender === name ? 'bg-blue-700 text-white ml-4' : 'bg-gray-700 text-gray-200 mr-4'}`}>
                      <p className="text-gray-400 text-[10px] mb-0.5">{msg.sender}</p>
                      {msg.text}
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            <form onSubmit={sendChat} className="p-3 border-t border-gray-700 flex gap-2">
              <input
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                placeholder="Message..."
                className="flex-1 bg-gray-900 text-gray-200 text-xs border border-gray-700 rounded px-2 py-1.5 focus:outline-none focus:border-blue-500"
              />
              <button type="submit" className="text-xs bg-blue-600 hover:bg-blue-700 px-2 py-1.5 rounded transition-colors">→</button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
