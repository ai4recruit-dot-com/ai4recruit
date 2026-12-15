import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { ReadOnlyNotice } from '../../components/recruiter/AccountStatusBanner.jsx';
import AppShell, { PageBack } from '../../components/recruiter/AppShell.jsx';
import { LoadingScreen, EmptyState, Pagination, PencilIcon } from '../../components/ui/index.jsx';
import InvitePanel from '../../components/recruiter/InvitePanel.jsx';
import { usePagedList } from '../../lib/usePagedList.js';

// Rendered inside AppShell so the sidebar, account block, status banner and
// help widget are the same here as on every other recruiter screen. The
// heading chips, the invite flow, the topic form and the fairness tab are
// unchanged - only the page chrome around them moved.

function ScoreBadge({ score, total, summary }) {
  // A weighted assessment leads with the weighted percentage, as the report does.
  const weighted = summary?.weighted;
  const pct = weighted ? summary.weightedPct : total > 0 ? (score / total) * 100 : 0;
  const text = weighted ? `${Math.round(pct)}% weighted` : `${Math.round(score * 10) / 10}/${total}`;
  if (pct >= 80) return <span className="badge-green">{text}</span>;
  if (pct >= 60) return <span className="badge-yellow">{text}</span>;
  return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">{text}</span>;
}

/** Search box above a paged list, shown once there is more than one page's worth. */
function ListSearch({ list, label }) {
  return (
    <input
      type="search"
      value={list.query}
      onChange={e => list.setQuery(e.target.value)}
      placeholder="Search name or email"
      aria-label={label}
      className="input h-9 max-w-xs py-1.5 text-sm"
    />
  );
}

function expiryLabel(iso) {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return null;
  const text = when.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return when < new Date() ? `Link expired ${text}` : `Link expires ${text}`;
}

const TOPIC_PACE = {
  code: () => 'code',
  case: (t) => `case study · ${Math.round((t.timeLimit || 1800) / 60)} min`,
  written: (t) => `essay · ${Math.round((t.timePerQuestion || 300) / 60)} min/answer`,
};

export default function AssessmentDetails() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const justUpdated = searchParams.get('updated') === '1';
  // Carried over from the create form, which invites from a spreadsheet the
  // moment the assessment exists - so the outcome of that send is reported on
  // the page the recruiter lands on rather than on the form they just left.
  const invitedCount = Number(searchParams.get('invited')) || 0;
  const inviteError = searchParams.get('inviteError') || '';
  // Set when the create form made this as the next round of a shortlist.
  const createdRound = Number(searchParams.get('round')) || 0;
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [addingTopics, setAddingTopics] = useState(false);
  const [newTopics, setNewTopics] = useState([{ name: '', timePerQuestion: 60 }]);
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState('');
  const [tab, setTab] = useState('results'); // 'results' | 'fairness'
  const [audit, setAudit] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  // Read-only: the results, the topics, the fairness report and the disclosure
  // PDF are all reads and all stay. Inviting and adding topics do not.
  const { readOnly } = useAccountStatus();

  // The assessment arrives without its invite and attempt lists; those come a
  // page at a time below, so a drive of thousands loads as fast as one of ten.
  const loadSummary = () => recruiterAPI.getAssessmentSummary(id).then(setAssessment);
  useEffect(() => {
    loadSummary().catch(() => setAssessment(null)).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const invites = usePagedList(p => recruiterAPI.listInvites(id, p), { deps: [id] });
  const results = usePagedList(p => recruiterAPI.listResults(id, p), { deps: [id] });

  async function afterInvite() {
    invites.reload();
    await loadSummary();
  }

  async function handleAddTopics(e) {
    e.preventDefault();
    setAddError('');
    if (newTopics.some(t => !t.name.trim())) return setAddError('Fill in all topic names');
    setAddLoading(true);
    try {
      await recruiterAPI.addTopics(id, newTopics);
      await loadSummary();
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
      <AppShell title="Assessment">
        <LoadingScreen label="Loading assessment" />
      </AppShell>
    );
  }

  if (!assessment) {
    return (
      <AppShell title="Assessment">
        <EmptyState
          title="Assessment not found"
          description="It may have been deleted, or the link may belong to another account."
          action={<Link to="/recruiter" className="btn-primary">Back to assessments</Link>}
        />
      </AppShell>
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

  return (
    <AppShell
      title={assessment.position}
      description="Assessment details"
      actions={
        <div className="flex items-center gap-2">
          {!readOnly && (
            <Link to={`/recruiter/assessments/${id}/edit`} className="btn-secondary btn-sm">
              <PencilIcon className="mr-1.5 h-3.5 w-3.5" /> Edit
            </Link>
          )}
          <Link to={`/recruiter/assessments/${id}/pipeline`} className="btn-primary btn-sm">
            Review <span aria-hidden="true">→</span>
          </Link>
        </div>
      }
    >
      <PageBack to="/recruiter" label="All assessments" />

      <div className="space-y-6">
        {(assessment.round || assessment.yearsOfExperience != null || assessment.experienceLevel || assessment.focusArea || assessment.passingScore != null || assessment.expiresAt) && (
          <div className="flex flex-wrap items-center gap-2">
            {assessment.round && (
              assessment.round.previousAssessmentId ? (
                <Link
                  to={`/recruiter/assessments/${assessment.round.previousAssessmentId}`}
                  className="text-xs px-2 py-0.5 rounded-full bg-cobalt-50 text-cobalt-700 hover:underline"
                >
                  Round {assessment.round.number} · after {assessment.round.previousPosition}
                </Link>
              ) : (
                <span className="text-xs px-2 py-0.5 rounded-full bg-cobalt-50 text-cobalt-700">Round {assessment.round.number}</span>
              )
            )}
            {assessment.yearsOfExperience != null ? (
              <span className="text-xs px-2 py-0.5 rounded-full bg-ink-100 text-ink-600">
                {assessment.yearsOfExperience === 0
                  ? 'Fresher'
                  : `${assessment.yearsOfExperience} yr${assessment.yearsOfExperience === 1 ? '' : 's'} experience`}
              </span>
            ) : assessment.experienceLevel && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-ink-100 text-ink-600 capitalize">
                {assessment.experienceLevel} level
              </span>
            )}
            {assessment.focusArea && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-cobalt-50 text-cobalt-700">
                Focus: {assessment.focusArea}
              </span>
            )}
            {assessment.passingScore != null && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700">
                Pass ≥ {assessment.passingScore}%
              </span>
            )}
            {assessment.expiresAt && expiryLabel(assessment.expiresAt) && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                {expiryLabel(assessment.expiresAt)}
              </span>
            )}
          </div>
        )}

        {justUpdated && (
          <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-green-700 flex items-center gap-3">
            <span className="text-xl">✅</span>
            <strong>Changes saved.</strong>
          </div>
        )}

        {/* Created banner */}
        {justCreated && (
          <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-green-700 flex items-center gap-3">
            <span className="text-xl">✅</span>
            <div>
              <strong>Assessment created successfully!</strong>{' '}
              {invitedCount > 0 && createdRound
                ? `${invitedCount} shortlisted candidate${invitedCount === 1 ? ' was' : 's were'} invited to Round ${createdRound}.`
                : invitedCount > 0
                ? `${invitedCount} candidate${invitedCount === 1 ? ' was' : 's were'} invited from your spreadsheet.`
                : 'Share the candidate link below to start inviting candidates.'}
            </div>
          </div>
        )}

        {/* The assessment was created but the spreadsheet invitations were not
            sent. Said here rather than on the form it was uploaded on, because
            by then the form is gone and the assessment is what exists. */}
        {inviteError && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
            <strong>The assessment was created, but the invitations were not sent.</strong>
            <p className="mt-0.5 text-sm">{inviteError}</p>
            <p className="mt-1 text-sm">Upload the file again below and nobody will be invited twice.</p>
          </div>
        )}

        {/* Invite candidates by email */}
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold text-ink-900">Invite Candidates by Email</h2>
            <button
              onClick={() => setInviteOpen(o => !o)}
              disabled={readOnly}
              title={readOnly ? 'Inviting candidates is paused while this account is deactivated' : undefined}
              className="btn-secondary text-sm py-1.5 px-3 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {inviteOpen ? 'Close' : '+ Invite'}
            </button>
          </div>

          {/* The list of people already invited stays below either way - this
              replaces the form, not the section. */}
          <ReadOnlyNotice action="Inviting candidates" className="mb-4" />

          {inviteOpen && !readOnly && (
            <div className="mb-4">
              {/* The same panel as on the create form; here it sends at once. */}
              <InvitePanel mode="send" assessmentId={id} onInvited={afterInvite} disabled={readOnly} />
            </div>
          )}

          {assessment.inviteCount > 0 ? (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <p className="text-xs font-medium text-ink-500 uppercase tracking-wide">Invited ({assessment.inviteCount.toLocaleString()})</p>
                {assessment.inviteCount > 10 && <ListSearch list={invites} label="Search invited candidates" />}
              </div>
              {invites.error && <p className="text-sm text-fail-600">{invites.error}</p>}
              {invites.loading && !invites.items.length && !invites.error && (
                <p className="py-3 text-center text-sm text-ink-400">Loading invited candidates…</p>
              )}
              {!invites.loading && invites.searching && invites.total === 0 && (
                <p className="py-3 text-center text-sm text-ink-400">Nobody invited matches “{invites.query.trim()}”.</p>
              )}
              <div className={`space-y-1.5 transition-opacity ${invites.loading ? 'opacity-50' : ''}`}>
                {invites.items.map(inv => (
                  <div key={inv.candidateEmail} className="flex items-center justify-between gap-3 text-sm py-1.5 px-3 bg-ink-50 rounded-lg border border-ink-100">
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-ink-800">{inv.candidateName}</span>
                      <span className="text-ink-400"> · {inv.candidateEmail}</span>
                    </div>
                    <span className="flex-shrink-0 text-xs text-ink-400">{inv.invitedAt ? new Date(inv.invitedAt).toLocaleDateString() : ''}</span>
                  </div>
                ))}
              </div>
              <Pagination
                className="mt-2"
                page={invites.page}
                pages={invites.pages}
                total={invites.total}
                pageSize={invites.pageSize}
                onPage={invites.setPage}
                onPageSize={invites.setPageSize}
                disabled={invites.loading}
              />
            </div>
          ) : (
            !inviteOpen && <p className="text-sm text-ink-400">No candidates invited yet. They can also self-start via the link above.</p>
          )}
        </div>

        {/* Topics */}
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="font-semibold text-ink-900">Topics ({assessment.topics.length})</h2>
            <button
              onClick={() => setAddingTopics(!addingTopics)}
              disabled={readOnly}
              title={readOnly ? 'Adding topics is paused while this account is deactivated' : undefined}
              className="btn-secondary text-sm py-1.5 px-3 disabled:cursor-not-allowed disabled:opacity-50"
            >
              + Add Topics
            </button>
          </div>

          {/* Adding a topic generates new questions, so it is a write however
              small it looks. The existing topics above stay readable. */}
          <ReadOnlyNotice action="Adding topics" className="mb-4" />
          <div className="flex flex-wrap gap-2">
            {assessment.topics.map((t, i) => (
              <div key={i} className="flex items-center gap-2 px-3 py-1.5 bg-cobalt-50 border border-cobalt-200 rounded-lg text-sm">
                <span className="font-medium text-cobalt-800">{t.name}</span>
                <span className="text-cobalt-500">·</span>
                <span className="text-cobalt-600">{TOPIC_PACE[t.type] ? TOPIC_PACE[t.type](t) : `${t.timePerQuestion}s/q`}</span>
                {Number.isInteger(t.weight) && <span className="text-cobalt-500">· {t.weight}%</span>}
                {(t.experienceLevel || t.focusArea) && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white text-cobalt-600 border border-cobalt-200" title={[t.experienceLevel && `${t.experienceLevel} level`, t.focusArea && `focus: ${t.focusArea}`].filter(Boolean).join(' · ')}>
                    custom
                  </span>
                )}
              </div>
            ))}
          </div>

          {addingTopics && !readOnly && (
            <form onSubmit={handleAddTopics} className="mt-4 pt-4 border-t border-ink-200 space-y-3">
              <p className="text-sm font-medium text-ink-700">Add more topics (new questions will be generated)</p>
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
              <button type="button" onClick={() => setNewTopics(p => [...p, { name: '', timePerQuestion: 60 }])} className="text-sm text-cobalt-600 hover:underline">+ Add another</button>
              {addError && <p className="text-sm text-red-600">{addError}</p>}
              {addLoading && <p className="text-sm text-cobalt-600">Generating questions...</p>}
              <div className="flex gap-2">
                <button type="submit" disabled={addLoading} className="btn-primary text-sm py-1.5">Save Topics</button>
                <button type="button" onClick={() => setAddingTopics(false)} className="btn-secondary text-sm py-1.5">Cancel</button>
              </div>
            </form>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-ink-200">
          {['results', 'fairness'].map(t => (
            <button
              key={t}
              onClick={() => handleTabChange(t)}
              className={`px-4 py-2 text-sm font-medium capitalize transition-colors border-b-2 -mb-px ${tab === t ? 'border-cobalt-600 text-cobalt-600' : 'border-transparent text-ink-500 hover:text-ink-700'}`}
            >
              {t === 'fairness' ? 'Fairness Report' : 'Results'} {t === 'results' && `(${assessment.sessionCount.toLocaleString()})`}
            </button>
          ))}
        </div>

        {/* Results tab */}
        {tab === 'results' && (
          <div className="card">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-ink-900">Candidate Results ({assessment.sessionCount.toLocaleString()})</h2>
              {assessment.sessionCount > 10 && <ListSearch list={results} label="Search results" />}
            </div>
            {results.error && <p className="mb-3 text-sm text-fail-600">{results.error}</p>}
            {assessment.sessionCount === 0 ? (
              <p className="text-ink-500 text-sm py-4 text-center">No candidates have taken this assessment yet.</p>
            ) : !results.loading && results.searching && results.total === 0 ? (
              <p className="text-ink-400 text-sm py-4 text-center">No result matches “{results.query.trim()}”.</p>
            ) : results.loading && !results.items.length && !results.error ? (
              <p className="text-ink-400 text-sm py-4 text-center">Loading results…</p>
            ) : (
              <>
              <div className={`space-y-4 transition-opacity ${results.loading ? 'opacity-50' : ''}`}>
                {results.items.map(s => (
                  <div key={s.id} className="border border-ink-200 rounded-lg overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 bg-ink-50">
                      <div className="min-w-0">
                        <p className="font-medium text-ink-900">{s.candidateName}</p>
                        <p className="truncate text-sm text-ink-500">{s.candidateEmail}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        {s.status === 'completed' ? (
                          <>
                            <ScoreBadge score={s.totalScore} total={s.totalPossible} summary={s.score} />
                            <span className="badge-green">Completed</span>
                          </>
                        ) : (
                          <span className="badge-yellow">In Progress</span>
                        )}
                      </div>
                    </div>
                    {s.topicResults.length > 0 && (
                      <div className="divide-y divide-ink-100">
                        {s.topicResults.map(r => (
                          <div key={r.topicIndex} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 text-sm">
                            <span className="text-ink-700">{r.topicName}</span>
                            <div className="flex items-center gap-3">
                              <div className="h-2 w-20 overflow-hidden rounded-full bg-ink-100 sm:w-32">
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
              <Pagination
                className="mt-4"
                page={results.page}
                pages={results.pages}
                total={results.total}
                pageSize={results.pageSize}
                onPage={results.setPage}
                onPageSize={results.setPageSize}
                disabled={results.loading}
              />
              </>
            )}
          </div>
        )}

        {/* Fairness tab */}
        {tab === 'fairness' && (
          <div className="card space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-ink-900">Fairness Report</h2>
              <button
                onClick={() => recruiterAPI.downloadDisclosure(id)}
                className="btn-secondary btn-sm"
              >
                Download AI disclosure PDF
              </button>
            </div>

            {auditLoading && (
              <div className="flex justify-center py-8">
                <div className="animate-spin w-8 h-8 border-4 border-cobalt-600 border-t-transparent rounded-full" />
              </div>
            )}

            {audit && audit.status === 'no_data' && (
              <p className="text-ink-500 text-sm text-center py-6">No completed sessions to audit yet.</p>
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
                        {audit.status === 'clean' ? 'No significant score disparities detected' : 'Score disparities detected - manual review recommended'}
                      </p>
                      <p className="text-sm text-ink-600 mt-0.5">
                        Overall mean: {audit.overallMean != null ? `${(audit.overallMean * 100).toFixed(1)}%` : 'N/A'} · {audit.totalSessions} completed sessions
                      </p>
                    </div>
                  </div>
                </div>

                {audit.groups && audit.groups.length > 0 && (
                  <div>
                    <h3 className="font-medium text-ink-900 mb-3 text-sm">Score by Inferred Demographic Group</h3>
                    <div className="space-y-3">
                      {audit.groups.map(g => (
                        <div key={g.label} className={`flex items-center justify-between p-3 rounded-lg border ${g.flagged ? 'border-red-200 bg-red-50' : 'border-ink-200 bg-ink-50'}`}>
                          <div>
                            <p className="text-sm font-medium text-ink-900">{g.label}</p>
                            <p className="text-xs text-ink-500">{g.count} candidate{g.count !== 1 ? 's' : ''}</p>
                          </div>
                          <div className="text-right">
                            {g.insufficientData ? (
                              <span className="text-xs text-ink-400">Insufficient data (n&lt;5)</span>
                            ) : (
                              <>
                                <p className={`font-semibold ${g.flagged ? 'text-red-700' : 'text-ink-900'}`}>{(g.mean * 100).toFixed(1)}%</p>
                                <p className="text-xs text-ink-500">{g.deviation > 0 ? '+' : ''}{(g.deviation * 100).toFixed(1)}% vs avg</p>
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
                    <h3 className="font-medium text-ink-900 mb-3 text-sm">Topic-Level Flags</h3>
                    <div className="space-y-2">
                      {audit.topicFlags.map((f, i) => (
                        <div key={i} className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm">
                          <span className="font-medium text-yellow-900">{f.topic}</span>
                          <span className="text-yellow-700"> - {f.group} scored {f.deviation > 0 ? '+' : ''}{(f.deviation * 100).toFixed(1)}% vs topic average (n={f.count})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="bg-ink-50 border border-ink-200 rounded-xl p-4 text-xs text-ink-500 space-y-1">
                  <p><strong>Methodology:</strong> {audit.methodology?.genderInference}</p>
                  <p><strong>Threshold:</strong> {audit.methodology && `${(audit.methodology.threshold * 100).toFixed(0)}% deviation · min ${audit.methodology.minSample} samples`}</p>
                  <p><strong>Disclaimer:</strong> {audit.methodology?.disclaimer}</p>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
