import { useState } from 'react';
import { interviewAPI, errorMessage } from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { useToast } from '../../lib/toast.jsx';
import AppShell from '../../components/recruiter/AppShell.jsx';
import { ReadOnlyNotice } from '../../components/recruiter/AccountStatusBanner.jsx';
import { PlusIcon, Pagination } from '../../components/ui/index.jsx';
import { usePagedList } from '../../lib/usePagedList.js';

// Moved into AppShell so this screen has the same sidebar, account block and
// help widget as Billing and Offers, rather than its own one-off header with a
// "← Dashboard" link standing in for navigation. The scheduling flow below is
// unchanged.

export default function Interviews() {
  // A page at a time from the API, newest first.
  const list = usePagedList(p => interviewAPI.list(p));
  const interviews = list.items;
  const loading = list.loading && !interviews.length && !list.searching;
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ candidateName: '', candidateEmail: '', scheduledAt: '', notes: '' });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [copyMsg, setCopyMsg] = useState('');
  const toast = useToast();
  // Rooms already scheduled stay listed and stay open - an interview booked
  // before the account lapsed still has to be able to happen. Scheduling a
  // new one is the write, and that is what stops.
  const { readOnly } = useAccountStatus();

  async function handleCreate(e) {
    e.preventDefault();
    // Enter in a text field submits a form even when the button is disabled.
    if (readOnly) return;
    setCreating(true);
    try {
      const data = await interviewAPI.create(form);
      setCreated(data);
      list.setPage(1);
      list.reload();
      setShowForm(false);
      setForm({ candidateName: '', candidateEmail: '', scheduledAt: '', notes: '' });
    } catch (err) {
      toast.error(errorMessage(err, 'That interview could not be created.'));
    } finally {
      setCreating(false);
    }
  }

  function copy(text, key) {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopyMsg(key);
        setTimeout(() => setCopyMsg(''), 2000);
      },
      () => toast.error('Could not copy that link. Select it and copy manually.')
    );
  }

  const statusColor = s => s === 'scheduled' ? 'badge-blue' : s === 'completed' ? 'badge-green' : 'badge-yellow';

  return (
    <AppShell
      title="Live interviews"
      description="Interview rooms you have scheduled, and the links that open them"
      actions={
        <button
          onClick={() => setShowForm(s => !s)}
          disabled={readOnly}
          title={readOnly ? 'Scheduling interviews is paused while this account is deactivated' : undefined}
          className="btn-primary btn-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusIcon /> <span className="hidden sm:inline">Schedule</span>
        </button>
      }
    >
      <div className="space-y-6">
        <ReadOnlyNotice action="Scheduling interviews" />

        {/* Created success banner */}
        {created && (
          <div className="card bg-green-50 border border-green-200">
            <h3 className="font-semibold text-green-800 mb-3">Interview Created Successfully</h3>
            <div className="space-y-2">
              {[
                { label: 'Interviewer Link (you)', url: created.interviewerLink },
                { label: 'Candidate Link (share this)', url: created.candidateLink },
              ].map(({ label, url }) => (
                <div key={label} className="flex flex-wrap items-center gap-2 rounded-lg border border-green-200 bg-white p-2">
                  <span className="w-full flex-shrink-0 text-xs text-ink-500 sm:w-36">{label}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-700">{url}</span>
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
        {showForm && !readOnly && (
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Schedule Live Interview</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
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
                <label className="label">Scheduled Date & Time <span className="text-ink-400 font-normal">(optional - triggers email invite)</span></label>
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
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-ink-900">Scheduled Interviews ({list.total.toLocaleString()})</h2>
            {(list.total > 10 || list.query) && (
              <input
                type="search"
                value={list.query}
                onChange={e => list.setQuery(e.target.value)}
                placeholder="Search name or email"
                aria-label="Search interviews"
                className="input h-9 max-w-xs py-1.5 text-sm"
              />
            )}
          </div>
          {list.error && <p className="mb-3 text-sm text-fail-600">{list.error}</p>}
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin w-8 h-8 border-4 border-cobalt-600 border-t-transparent rounded-full" />
            </div>
          ) : interviews.length === 0 ? (
            <p className="text-ink-500 text-sm text-center py-8">
              {list.searching ? `No interview matches “${list.query.trim()}”.` : 'No interviews scheduled yet.'}
            </p>
          ) : (
            <div className={`space-y-3 transition-opacity ${list.loading ? 'opacity-60' : ''}`}>
              {interviews.map(iv => (
                <div key={iv.id} className="flex flex-col gap-3 rounded-xl border border-ink-200 p-4 transition-colors hover:border-cobalt-200 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900">{iv.candidateName}</p>
                    <p className="truncate text-sm text-ink-500">{iv.candidateEmail}</p>
                    {iv.scheduledAt && (
                      <p className="text-xs text-ink-400 mt-0.5">
                        {new Date(iv.scheduledAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-3">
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
              <Pagination
                page={list.page}
                pages={list.pages}
                total={list.total}
                pageSize={list.pageSize}
                onPage={list.setPage}
                onPageSize={list.setPageSize}
                disabled={list.loading}
              />
            </div>
          )}
        </div>

        {/* Info box */}
        <div className="card bg-cobalt-50 border border-cobalt-200">
          <h3 className="font-semibold text-cobalt-900 mb-2">How Live Interviews Work</h3>
          <ul className="text-sm text-cobalt-800 space-y-1.5">
            <li>• Create an interview room - both links are emailed automatically, and each one carries its own access token</li>
            <li>• Nobody signs in: the link is the credential, and it only opens that room in that role</li>
            <li>• The room asks for camera and microphone on arrival - allow it, or the other side sees nothing</li>
            <li>• Video connects peer-to-peer once <em>both</em> participants have a camera running</li>
            <li>• Code, chat and language selection sync live; interviewer notes stay private</li>
            <li>• Interviewer ends the session with the "End Interview" button</li>
          </ul>
        </div>
      </div>
    </AppShell>
  );
}
