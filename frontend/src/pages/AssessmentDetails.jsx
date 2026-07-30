import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { recruiterAPI, errorMessage } from '../api.js';

function ScoreBadge({ score, total }) {
  const pct = total > 0 ? (score / total) * 100 : 0;
  if (pct >= 80) return <span className="badge-green">{score}/{total}</span>;
  if (pct >= 60) return <span className="badge-yellow">{score}/{total}</span>;
  return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">{score}/{total}</span>;
}

export default function AssessmentDetails() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copyMsg, setCopyMsg] = useState(false);
  const [addingTopics, setAddingTopics] = useState(false);
  const [newTopics, setNewTopics] = useState([{ name: '', timePerQuestion: 60 }]);
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState('');
  const [tab, setTab] = useState('results'); // 'results' | 'fairness'
  const [audit, setAudit] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);

  useEffect(() => {
    recruiterAPI.getAssessment(id)
      .then(setAssessment)
      .finally(() => setLoading(false));
  }, [id]);

  async function handleInvite(e) {
    e.preventDefault();
    setInviteMsg('');
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    setInviteLoading(true);
    try {
      const res = await recruiterAPI.inviteCandidate(id, inviteName.trim(), inviteEmail.trim());
      const updated = await recruiterAPI.getAssessment(id);
      setAssessment(updated);
      setInviteMsg(res.emailSent
        ? `✓ Invite emailed to ${inviteEmail.trim()}`
        : `Saved. Email not sent (server email not configured).`);
      setInviteName('');
      setInviteEmail('');
    } catch (err) {
      setInviteMsg(err.response?.data?.error || 'Failed to invite candidate');
    } finally {
      setInviteLoading(false);
    }
  }

  function copyLink() {
    const url = `${window.location.origin}/assess/${id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopyMsg(true);
      setTimeout(() => setCopyMsg(false), 2000);
    });
  }

  async function handleAddTopics(e) {
    e.preventDefault();
    setAddError('');
    if (newTopics.some(t => !t.name.trim())) return setAddError('Fill in all topic names');
    setAddLoading(true);
    try {
      await recruiterAPI.addTopics(id, newTopics);
      const updated = await recruiterAPI.getAssessment(id);
      setAssessment(updated);
      setAddingTopics(false);
      setNewTopics([{ name: '', timePerQuestion: 60 }]);
    } catch (err) {
      setAddError(err.response?.data?.error || 'Failed to add topics');
    } finally {
      setAddLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!assessment) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <p className="text-gray-500 mb-4">Assessment not found</p>
          <Link to="/recruiter" className="btn-primary">Back to Dashboard</Link>
        </div>
      </div>
    );
  }

  async function loadAudit() {
    if (audit) return;
    setAuditLoading(true);
    try {
      setAudit(await recruiterAPI.getFairness(id));
    } catch (err) {
      setAudit({ status: 'error', message: errorMessage(err) });
    } finally {
      setAuditLoading(false);
    }
  }

  function handleTabChange(t) {
    setTab(t);
    if (t === 'fairness') loadAudit();
  }

  const candidateUrl = `${window.location.origin}/assess/${id}`;

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-5xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/recruiter" className="text-gray-400 hover:text-gray-600">← Dashboard</Link>
            <div>
              <h1 className="font-bold text-lg text-gray-900">{assessment.position}</h1>
              {(assessment.yearsOfExperience != null || assessment.experienceLevel || assessment.focusArea || assessment.passingScore != null) && (
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  {assessment.yearsOfExperience != null ? (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                      {assessment.yearsOfExperience === 0
                        ? 'Fresher'
                        : `${assessment.yearsOfExperience} yr${assessment.yearsOfExperience === 1 ? '' : 's'} experience`}
                    </span>
                  ) : assessment.experienceLevel && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 capitalize">
                      {assessment.experienceLevel} level
                    </span>
                  )}
                  {assessment.focusArea && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                      Focus: {assessment.focusArea}
                    </span>
                  )}
                  {assessment.passingScore != null && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700">
                      Pass ≥ {assessment.passingScore}%
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
          <Link to={`/recruiter/assessments/${id}/pipeline`} className="btn-primary text-sm py-2 px-4">
            View Pipeline →
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        {/* Created banner */}
        {justCreated && (
          <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-green-700 flex items-center gap-3">
            <span className="text-xl">✅</span>
            <div>
              <strong>Assessment created successfully!</strong> Share the candidate link below to start inviting candidates.
            </div>
          </div>
        )}

        {/* Candidate link */}
        <div className="card">
          <h2 className="font-semibold text-gray-900 mb-3">Candidate Link</h2>
          <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg border border-gray-200">
            <span className="flex-1 text-sm text-gray-700 font-mono truncate">{candidateUrl}</span>
            <button onClick={copyLink} className="btn-secondary text-sm py-1.5 px-3 flex-shrink-0">
              {copyMsg ? '✓ Copied!' : 'Copy'}
            </button>
          </div>
        </div>

        {/* Invite candidates by email */}
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-gray-900">Invite Candidates by Email</h2>
            <button onClick={() => setInviteOpen(o => !o)} className="btn-secondary text-sm py-1.5 px-3">
              {inviteOpen ? 'Close' : '+ Invite'}
            </button>
          </div>

          {inviteOpen && (
            <form onSubmit={handleInvite} className="flex flex-col sm:flex-row gap-2 mb-4">
              <input
                type="text" value={inviteName} onChange={e => setInviteName(e.target.value)}
                placeholder="Candidate name" className="input flex-1" required
              />
              <input
                type="email" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)}
                placeholder="candidate@email.com" className="input flex-1" required
              />
              <button type="submit" disabled={inviteLoading} className="btn-primary text-sm py-2 px-4 whitespace-nowrap">
                {inviteLoading ? 'Sending...' : 'Send Invite'}
              </button>
            </form>
          )}
          {inviteMsg && <p className="text-sm text-gray-600 mb-3">{inviteMsg}</p>}

          {assessment.invites && assessment.invites.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Invited ({assessment.invites.length})</p>
              {assessment.invites.map((inv, i) => (
                <div key={i} className="flex items-center justify-between text-sm py-1.5 px-3 bg-gray-50 rounded-lg border border-gray-100">
                  <div>
                    <span className="font-medium text-gray-800">{inv.candidateName}</span>
                    <span className="text-gray-400"> · {inv.candidateEmail}</span>
                  </div>
                  <span className="text-xs text-gray-400">{new Date(inv.invitedAt).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          ) : (
            !inviteOpen && <p className="text-sm text-gray-400">No candidates invited yet. They can also self-start via the link above.</p>
          )}
        </div>

        {/* Topics */}
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900">Topics ({assessment.topics.length})</h2>
            <button onClick={() => setAddingTopics(!addingTopics)} className="btn-secondary text-sm py-1.5 px-3">
              + Add Topics
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {assessment.topics.map((t, i) => (
              <div key={i} className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-sm">
                <span className="font-medium text-blue-800">{t.name}</span>
                <span className="text-blue-500">·</span>
                <span className="text-blue-600">{t.type === 'code' ? 'code' : `${t.timePerQuestion}s/q`}</span>
                {(t.experienceLevel || t.focusArea) && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white text-blue-600 border border-blue-200" title={[t.experienceLevel && `${t.experienceLevel} level`, t.focusArea && `focus: ${t.focusArea}`].filter(Boolean).join(' · ')}>
                    custom
                  </span>
                )}
              </div>
            ))}
          </div>

          {addingTopics && (
            <form onSubmit={handleAddTopics} className="mt-4 pt-4 border-t border-gray-200 space-y-3">
              <p className="text-sm font-medium text-gray-700">Add more topics (new questions will be generated)</p>
              {newTopics.map((t, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    type="text"
                    value={t.name}
                    onChange={e => setNewTopics(prev => prev.map((tp, j) => j === i ? { ...tp, name: e.target.value } : tp))}
                    placeholder="Topic name"
                    className="input flex-1"
                  />
                  <select
                    value={t.timePerQuestion}
                    onChange={e => setNewTopics(prev => prev.map((tp, j) => j === i ? { ...tp, timePerQuestion: Number(e.target.value) } : tp))}
                    className="input w-36"
                  >
                    <option value={30}>30s</option>
                    <option value={45}>45s</option>
                    <option value={60}>60s</option>
                    <option value={90}>90s</option>
                    <option value={120}>120s</option>
                  </select>
                  {newTopics.length > 1 && (
                    <button type="button" onClick={() => setNewTopics(p => p.filter((_, j) => j !== i))} className="text-red-400 hover:text-red-600 px-2">×</button>
                  )}
                </div>
              ))}
              <button type="button" onClick={() => setNewTopics(p => [...p, { name: '', timePerQuestion: 60 }])} className="text-sm text-blue-600 hover:underline">+ Add another</button>
              {addError && <p className="text-sm text-red-600">{addError}</p>}
              {addLoading && <p className="text-sm text-blue-600">Generating questions...</p>}
              <div className="flex gap-2">
                <button type="submit" disabled={addLoading} className="btn-primary text-sm py-1.5">Save Topics</button>
                <button type="button" onClick={() => setAddingTopics(false)} className="btn-secondary text-sm py-1.5">Cancel</button>
              </div>
            </form>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-gray-200">
          {['results', 'fairness'].map(t => (
            <button
              key={t}
              onClick={() => handleTabChange(t)}
              className={`px-4 py-2 text-sm font-medium capitalize transition-colors border-b-2 -mb-px ${tab === t ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              {t === 'fairness' ? 'Fairness Report' : 'Results'} {t === 'results' && `(${assessment.sessions.length})`}
            </button>
          ))}
        </div>

        {/* Results tab */}
        {tab === 'results' && (
          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-4">Candidate Results ({assessment.sessions.length})</h2>
            {assessment.sessions.length === 0 ? (
              <p className="text-gray-500 text-sm py-4 text-center">No candidates have taken this assessment yet.</p>
            ) : (
              <div className="space-y-4">
                {assessment.sessions.map(s => (
                  <div key={s.id} className="border border-gray-200 rounded-lg overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-3 bg-gray-50">
                      <div>
                        <p className="font-medium text-gray-900">{s.candidateName}</p>
                        <p className="text-sm text-gray-500">{s.candidateEmail}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        {s.status === 'completed' ? (
                          <>
                            <ScoreBadge score={s.totalScore} total={s.totalPossible} />
                            <span className="badge-green">Completed</span>
                          </>
                        ) : (
                          <span className="badge-yellow">In Progress</span>
                        )}
                      </div>
                    </div>
                    {s.topicResults.length > 0 && (
                      <div className="divide-y divide-gray-100">
                        {s.topicResults.map(r => (
                          <div key={r.topicIndex} className="flex items-center justify-between px-4 py-2 text-sm">
                            <span className="text-gray-700">{r.topicName}</span>
                            <div className="flex items-center gap-3">
                              <div className="w-32 h-2 bg-gray-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${r.score / r.total >= 0.8 ? 'bg-green-500' : r.score / r.total >= 0.6 ? 'bg-yellow-400' : 'bg-red-400'}`}
                                  style={{ width: `${(r.score / r.total) * 100}%` }}
                                />
                              </div>
                              <ScoreBadge score={r.score} total={r.total} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Fairness tab */}
        {tab === 'fairness' && (
          <div className="card space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gray-900">Fairness Report</h2>
              <button
                onClick={() => recruiterAPI.downloadDisclosure(id)}
                className="btn-secondary btn-sm"
              >
                Download AI disclosure PDF
              </button>
            </div>

            {auditLoading && (
              <div className="flex justify-center py-8">
                <div className="animate-spin w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full" />
              </div>
            )}

            {audit && audit.status === 'no_data' && (
              <p className="text-gray-500 text-sm text-center py-6">No completed sessions to audit yet.</p>
            )}

            {audit && audit.status === 'error' && (
              <p className="text-red-500 text-sm">Failed to load fairness report.</p>
            )}

            {audit && (audit.status === 'clean' || audit.status === 'flags_found') && (
              <>
                <div className={`rounded-xl p-4 border ${audit.status === 'clean' ? 'bg-green-50 border-green-200' : 'bg-yellow-50 border-yellow-200'}`}>
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{audit.status === 'clean' ? '✅' : '⚠️'}</span>
                    <div>
                      <p className={`font-semibold ${audit.status === 'clean' ? 'text-green-900' : 'text-yellow-900'}`}>
                        {audit.status === 'clean' ? 'No significant score disparities detected' : 'Score disparities detected — manual review recommended'}
                      </p>
                      <p className="text-sm text-gray-600 mt-0.5">
                        Overall mean: {audit.overallMean != null ? `${(audit.overallMean * 100).toFixed(1)}%` : 'N/A'} · {audit.totalSessions} completed sessions
                      </p>
                    </div>
                  </div>
                </div>

                {audit.groups && audit.groups.length > 0 && (
                  <div>
                    <h3 className="font-medium text-gray-900 mb-3 text-sm">Score by Inferred Demographic Group</h3>
                    <div className="space-y-3">
                      {audit.groups.map(g => (
                        <div key={g.label} className={`flex items-center justify-between p-3 rounded-lg border ${g.flagged ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-gray-50'}`}>
                          <div>
                            <p className="text-sm font-medium text-gray-900">{g.label}</p>
                            <p className="text-xs text-gray-500">{g.count} candidate{g.count !== 1 ? 's' : ''}</p>
                          </div>
                          <div className="text-right">
                            {g.insufficientData ? (
                              <span className="text-xs text-gray-400">Insufficient data (n&lt;5)</span>
                            ) : (
                              <>
                                <p className={`font-semibold ${g.flagged ? 'text-red-700' : 'text-gray-900'}`}>{(g.mean * 100).toFixed(1)}%</p>
                                <p className="text-xs text-gray-500">{g.deviation > 0 ? '+' : ''}{(g.deviation * 100).toFixed(1)}% vs avg</p>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {audit.topicFlags && audit.topicFlags.length > 0 && (
                  <div>
                    <h3 className="font-medium text-gray-900 mb-3 text-sm">Topic-Level Flags</h3>
                    <div className="space-y-2">
                      {audit.topicFlags.map((f, i) => (
                        <div key={i} className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm">
                          <span className="font-medium text-yellow-900">{f.topic}</span>
                          <span className="text-yellow-700"> — {f.group} scored {f.deviation > 0 ? '+' : ''}{(f.deviation * 100).toFixed(1)}% vs topic average (n={f.count})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-xs text-gray-500 space-y-1">
                  <p><strong>Methodology:</strong> {audit.methodology?.genderInference}</p>
                  <p><strong>Threshold:</strong> {audit.methodology && `${(audit.methodology.threshold * 100).toFixed(0)}% deviation · min ${audit.methodology.minSample} samples`}</p>
                  <p><strong>Disclaimer:</strong> {audit.methodology?.disclaimer}</p>
                  <Link to="/transparency" className="text-blue-600 hover:underline">Full methodology →</Link>
                </div>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
