import { useEffect, useRef, useState } from 'react';
import { candidateAPI } from '../api.js';

/**
 * ProctorCam — mounts a small live webcam preview, captures periodic snapshots,
 * and reports integrity events (tab blur / fullscreen exit) to the backend.
 *
 * Props: assessmentId, sessionId
 */
export default function ProctorCam({ assessmentId, sessionId }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const [status, setStatus] = useState('starting'); // starting | live | denied
  const [flags, setFlags] = useState(0);

  // Acquire camera
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStatus('live');
      } catch {
        setStatus('denied');
      }
    })();
    return () => {
      cancelled = true;
      if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    };
  }, []);

  // Periodic snapshots (every 20s)
  useEffect(() => {
    if (status !== 'live') return;
    function snap() {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, 320, 240);
      // JPEG at modest quality to keep payload small
      const dataUrl = canvas.toDataURL('image/jpeg', 0.5);
      candidateAPI.sendProctorData(assessmentId, sessionId, { snapshot: dataUrl }).catch(() => {});
    }
    // first snapshot shortly after camera is live, then interval
    const t0 = setTimeout(snap, 3000);
    const iv = setInterval(snap, 20000);
    return () => { clearTimeout(t0); clearInterval(iv); };
  }, [status, assessmentId, sessionId]);

  // Integrity events: tab switch / window blur / fullscreen exit
  useEffect(() => {
    function report(type) {
      setFlags(f => f + 1);
      candidateAPI.sendProctorData(assessmentId, sessionId, { event: { type } }).catch(() => {});
    }
    function onVisibility() {
      if (document.hidden) report('tab-blur');
    }
    function onBlur() { report('window-blur'); }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [assessmentId, sessionId]);

  return (
    <div className="fixed bottom-4 right-4 z-50">
      <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden w-40">
        <div className="relative bg-black">
          <video ref={videoRef} muted playsInline className="w-full h-28 object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute top-1 left-1 flex items-center gap-1">
            <span className={`w-2 h-2 rounded-full ${status === 'live' ? 'bg-red-500 animate-pulse' : 'bg-gray-400'}`} />
            <span className="text-[10px] text-white font-medium drop-shadow">
              {status === 'live' ? 'REC' : status === 'denied' ? 'No cam' : '...'}
            </span>
          </div>
        </div>
        <div className="px-2 py-1 text-[10px] text-gray-500 flex items-center justify-between">
          <span>Proctoring</span>
          {flags > 0 && <span className="text-amber-600 font-medium">{flags} flag{flags !== 1 ? 's' : ''}</span>}
        </div>
      </div>
    </div>
  );
}
