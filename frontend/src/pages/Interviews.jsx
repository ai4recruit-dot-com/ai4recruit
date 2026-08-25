import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { interviewAPI, errorMessage } from '../api.js';

export default function Interviews() {
  const [interviews, setInterviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ candidateName: '', candidateEmail: '', scheduledAt: '', notes: '' });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [copyMsg, setCopyMsg] = useState('');

  useEffect(() => {
    interviewAPI.list()
      .then(setInterviews)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const data = await interviewAPI.create(form);
      setCreated(data);
      setInterviews(prev => [{ ...form, id: data.id, roomId: data.roomId, status: 'scheduled', createdAt: new Date().toISOString() }, ...prev]);
      setShowForm(false);
      setForm({ candidateName: '', candidateEmail: '', scheduledAt: '', notes: '' });
    } catch (err) {
      alert(errorMessage(err, 'That interview could not be created.'));
    } finally {
      setCreating(false);
    }
  }

  function copy(text, key) {
    navigator.clipboard.writeText(text).then(() => {
      setCopyMsg(key);
      setTimeout(() => setCopyMsg(''), 2000);
    });
  }

  const statusColor = s => s === 'scheduled' ? 'badge-blue' : s === 'completed' ? 'badge-green' : 'badge-yellow';

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="bg-white border-b border-ink-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link to="/recruiter" className="text-ink-400 hover:text-ink-600">← Dashboard</Link>
            <h1 className="font-bold text-lg text-ink-900">Live Interviews</h1>
          </div>
          <button onClick={() => setShowForm(s => !s)} className="btn-primary">
            + Schedule Interview
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        {/* Created success banner */}
        {created && (
          <div className="card bg-green-50 border border-green-200">
            <h3 className="font-semibold text-green-800 mb-3">Interview Created Successfully</h3>
            <div className="space-y-2">
              {[
                { label: 'Interviewer Link (you)', url: created.interviewerLink },
                { label: 'Candidate Link (share this)', url: created.candidateLink },
              ].map(({ label, url }) => (
                <div key={label} className="flex items-center gap-2 p-2 bg-white rounded-lg border border-green-200">
                  <span className="text-xs text-ink-500 w-36 flex-shrink-0">{label}</span>
                  <span className="flex-1 text-xs font-mono text-ink-700 truncate">{url}</span>
                  <button
                    onClick={() => copy(url, label)}
                    className="text-xs btn-secondary py-1 px-2 flex-shrink-0"
                  >
                    {copyMsg === label ? '✓' : 'Copy'}
                  </button>
                  <a href={url} target="_blank" rel="noreferrer" className="text-xs text-cobalt-600 hover:underline flex-shrink-0">Open →</a>
                </div>
              ))}
            </div>
            <button onClick={() => setCreated(null)} className="text-xs text-ink-400 hover:text-ink-600 mt-3">Dismiss</button>
          </div>
        )}

        {/* Create form */}
        {showForm && (
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Schedule Live Interview</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label">Candidate Name *</label>
                  <input className="input" required value={form.candidateName}
                    onChange={e => setForm(f => ({ ...f, candidateName: e.target.value }))}
                    placeholder="Jane Smith" />
                </div>
                <div>
                  <label className="label">Candidate Email *</label>
                  <input className="input" type="email" required value={form.candidateEmail}
                    onChange={e => setForm(f => ({ ...f, candidateEmail: e.target.value }))}
                    placeholder="jane@example.com" />
                </div>
              </div>
              <div>
                <label className="label">Scheduled Date & Time <span className="text-ink-400 font-normal">(optional — triggers email invite)</span></label>
                <input className="input max-w-xs" type="datetime-local" value={form.scheduledAt}
                  onChange={e => setForm(f => ({ ...f, scheduledAt: e.target.value }))}
                  min={new Date().toISOString().slice(0, 16)} />
              </div>
              <div>
                <label className="label">Notes <span className="text-ink-400 font-normal">(internal, not sent to candidate)</span></label>
                <textarea className="input" rows={2} value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Topics to cover, context..." />
              </div>
              <div className="flex gap-3">
                <button type="submit" disabled={creating} className="btn-primary">
                  {creating ? 'Creating...' : 'Create Interview Room'}
                </button>
                <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
              </div>
            </form>
          </div>
        )}

        {/* Interview list */}
        <div className="card">
          <h2 className="font-semibold text-ink-900 mb-4">Scheduled Interviews ({interviews.length})</h2>
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin w-8 h-8 border-4 border-cobalt-600 border-t-transparent rounded-full" />
            </div>
          ) : interviews.length === 0 ? (
            <p className="text-ink-500 text-sm text-center py-8">No interviews scheduled yet.</p>
          ) : (
            <div className="space-y-3">
              {interviews.map(iv => (
                <div key={iv.id} className="flex items-center justify-between p-4 border border-ink-200 rounded-xl hover:border-cobalt-200 transition-colors">
                  <div>
                    <p className="font-medium text-ink-900">{iv.candidateName}</p>
                    <p className="text-sm text-ink-500">{iv.candidateEmail}</p>
                    {iv.scheduledAt && (
                      <p className="text-xs text-ink-400 mt-0.5">
                        {new Date(iv.scheduledAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={statusColor(iv.status)}>{iv.status}</span>
                    <a
                      href={`/interview/${iv.roomId}?role=interviewer`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-primary text-xs py-1.5 px-3"
                    >
                      Open Room →
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Info box */}
        <div className="card bg-cobalt-50 border border-cobalt-200">
          <h3 className="font-semibold text-cobalt-900 mb-2">How Live Interviews Work</h3>
          <ul className="text-sm text-cobalt-800 space-y-1.5">
            <li>• Create an interview room — both links are emailed automatically, and each one carries its own access token</li>
            <li>• Nobody signs in: the link is the credential, and it only opens that room in that role</li>
            <li>• The room asks for camera and microphone on arrival — allow it, or the other side sees nothing</li>
            <li>• Video connects peer-to-peer once <em>both</em> participants have a camera running</li>
            <li>• Code, chat and language selection sync live; interviewer notes stay private</li>
            <li>• Interviewer ends the session with the "End Interview" button</li>
          </ul>
        </div>
      </main>
    </div>
  );
}
