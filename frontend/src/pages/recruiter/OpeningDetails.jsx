import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { openingAPI, recruiterAPI, errorMessage } from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { usePlanFeatures } from '../../lib/planFeatures.js';
import { useToast } from '../../lib/toast.jsx';
import { usePagedList } from '../../lib/usePagedList.js';
import AppShell, { PageBack } from '../../components/recruiter/AppShell.jsx';
import ResumeUpload, { SOURCE_LABELS } from '../../components/recruiter/ResumeUpload.jsx';
import ApplicantDetail, { VerdictBadge } from '../../components/recruiter/ApplicantDetail.jsx';
import { publicLink } from '../../lib/seo.js';
import {
  Alert, Badge, Button, LoadingScreen, Meter, Modal, Pagination, Tabs,
  CopyIcon, CheckIcon, UsersIcon, ArrowRightIcon,
} from '../../components/ui/index.jsx';

const LINK_SOURCES = ['linkedin', 'naukri', 'indeed', 'internshala'];

export default function OpeningDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const { readOnly } = useAccountStatus();

  const [opening, setOpening] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState('all');
  const [sort, setSort] = useState('score');
  const [source, setSource] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState('');
  const [openId, setOpenId] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [showUpload, setShowUpload] = useState(params.get('created') === '1');

  const loadOpening = useCallback(() => openingAPI.get(id)
    .then((o) => { setOpening(o); return o; })
    .catch((err) => { setLoadError(errorMessage(err, 'This job opening could not be loaded.')); return null; }), [id]);

  useEffect(() => { loadOpening(); }, [loadOpening]);

  const list = usePagedList(
    p => openingAPI.applicants(id, { ...p, view, sort, source: source || undefined }),
    { deps: [id, view, sort, source] },
  );

  // While resumes are being screened the list fills in by itself.
  const screening = !!opening?.screening;
  useEffect(() => {
    if (!screening) return undefined;
    const timer = setInterval(() => {
      loadOpening();
      list.reload();
    }, 4000);
    return () => clearInterval(timer);
  }, [screening, loadOpening, list.reload]);

  if (loadError) {
    return (
      <AppShell title="Job opening">
        <PageBack to="/recruiter/jobs" label="Job openings" />
        <Alert tone="error" title="Could not open this job">{loadError}</Alert>
      </AppShell>
    );
  }
  if (!opening) return <LoadingScreen label="Loading the job opening" />;

  const c = opening.counts || {};
  const notInvited = (c.shortlisted || 0) - (c.invited || 0);

  async function refreshAll() {
    await loadOpening();
    list.reload();
  }

  async function decide(decision) {
    if (!selected.size) return;
    setBusy(decision || 'clear');
    try {
      await openingAPI.decide(id, [...selected], decision);
      toast.success(decision === 'shortlisted'
        ? `${selected.size} shortlisted.`
        : decision === 'rejected' ? `${selected.size} marked as not a fit.` : 'Marks cleared.');
      setSelected(new Set());
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err, 'Those marks could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  async function setStatus(status) {
    setBusy('status');
    try {
      setOpening(await openingAPI.update(id, { status }).then(o => ({ ...opening, ...o })));
    } catch (err) {
      toast.error(errorMessage(err, 'That could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  async function removeOpening() {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete "${opening.title}" and all ${c.total || 0} applicants on it? This cannot be undone.`)) return;
    try {
      await openingAPI.remove(id);
      navigate('/recruiter/jobs');
    } catch (err) {
      toast.error(errorMessage(err, 'The job opening could not be deleted.'));
    }
  }

  async function retryFailed() {
    setBusy('retry');
    try {
      await openingAPI.rescreen(id, 'failed');
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err, 'Screening could not be restarted.'));
    } finally {
      setBusy('');
    }
  }

  const pageIds = list.items.map(r => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every(x => selected.has(x));
  const toggle = (rowId) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
    return next;
  });
  const togglePage = () => setSelected((prev) => {
    const next = new Set(prev);
    pageIds.forEach(x => (allOnPage ? next.delete(x) : next.add(x)));
    return next;
  });

  const done = (c.screened || 0) + (c.failed || 0) + (c.flagged || 0);

  return (
    <AppShell
      title={opening.title}
      description={[opening.location, opening.status === 'closed' ? 'Closed' : 'Taking applications'].filter(Boolean).join(' · ')}
      wide
      actions={(
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setStatus(opening.status === 'closed' ? 'open' : 'closed')}
            disabled={readOnly || busy === 'status'}
            className="btn-secondary btn-sm"
          >
            {opening.status === 'closed' ? 'Reopen' : 'Close applications'}
          </button>
          <button type="button" onClick={removeOpening} disabled={readOnly} className="btn-ghost btn-sm text-fail-600">Delete</button>
        </div>
      )}
    >
      <PageBack to="/recruiter/jobs" label="Job openings" />
      <div className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <Requirements opening={opening} onSaved={setOpening} screened={c.screened || 0} onRescore={refreshAll} readOnly={readOnly} />
          <ApplyLinks opening={opening} counts={c.sources || {}} />
        </div>

        <div className="card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-ink-900">Add applicants</h2>
              <p className="mt-0.5 text-xs text-ink-500">
                Resumes you downloaded from Naukri, LinkedIn, Indeed or Internshala, or the applicant list they export.
                Applicants who use the apply links above arrive here by themselves.
              </p>
            </div>
            {!showUpload && (
              <button type="button" onClick={() => setShowUpload(true)} disabled={readOnly} className="btn-secondary btn-sm">Upload resumes</button>
            )}
          </div>
          {showUpload && (
            <div className="mt-4">
              <ResumeUpload openingId={id} disabled={readOnly} onAdded={() => refreshAll()} />
            </div>
          )}
        </div>

        {(screening || c.failed > 0 || c.flagged > 0) && (
          <div className="card space-y-2">
            {screening && (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-ink-800">Reading and scoring resumes…</span>
                  <span className="tabular-nums text-ink-500">{done} of {c.total}</span>
                </div>
                <Meter percent={c.total ? (done / c.total) * 100 : 0} tone="blue" showTicks={false} />
                <p className="text-xs text-ink-400">The list below fills in as each one is done. You can leave this page; it carries on.</p>
              </>
            )}
            {!screening && c.flagged > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-ink-700">
                  {c.flagged} resume{c.flagged === 1 ? ' contains' : 's contain'} text written to instruct the AI, so {c.flagged === 1 ? 'it was' : 'they were'} not scored.
                  Read {c.flagged === 1 ? 'it' : 'them'} yourself.
                </span>
                <button type="button" onClick={() => { setView('unscreened'); list.setPage(1); }} className="btn-ghost btn-sm">Show</button>
              </div>
            )}
            {!screening && c.failed > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-ink-700">{c.failed} resume{c.failed === 1 ? '' : 's'} could not be screened.</span>
                <Button size="sm" variant="secondary" onClick={retryFailed} loading={busy === 'retry'} disabled={readOnly}>Try again</Button>
              </div>
            )}
          </div>
        )}

        {notInvited > 0 && (
          <div className="card flex flex-wrap items-center justify-between gap-3 border-cobalt-200 bg-cobalt-50/60">
            <div>
              <p className="font-semibold text-ink-900">{notInvited} shortlisted applicant{notInvited === 1 ? '' : 's'} ready for an assessment</p>
              <p className="mt-0.5 text-xs text-ink-600">
                Build the assessment from this job description and they are invited as soon as it is created, or send them one you already have.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setInviteOpen(true)} disabled={readOnly} className="btn-secondary btn-sm">Use an existing assessment</button>
              <Link to={`/recruiter/new?fromOpening=${id}`} className={`btn-primary btn-sm ${readOnly ? 'pointer-events-none opacity-50' : ''}`}>
                Create assessment from this job <ArrowRightIcon className="ml-1" />
              </Link>
            </div>
          </div>
        )}

        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold text-ink-900">Applicants</h2>
            <p className="text-xs text-ink-400">Scored without seeing names, contact details, location or schools.</p>
          </div>
          <Tabs
            value={view}
            onChange={(v) => { setView(v); list.setPage(1); }}
            tabs={[
              { value: 'all', label: 'All', count: c.total || 0 },
              { value: 'shortlisted', label: 'Shortlisted', count: c.shortlisted || 0 },
              { value: 'rejected', label: 'Not a fit', count: c.rejected || 0 },
              { value: 'unscreened', label: 'Not screened yet', count: (c.queued || 0) + (c.failed || 0) + (c.flagged || 0) },
              { value: 'invited', label: 'Invited', count: c.invited || 0 },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={list.query}
              onChange={e => list.setQuery(e.target.value)}
              placeholder="Search name, email, title or skill"
              className="input h-9 w-full sm:w-72"
            />
            <select value={sort} onChange={e => setSort(e.target.value)} className="input h-9 w-auto py-1 pr-8 text-sm">
              <option value="score">Best match first</option>
              <option value="newest">Newest first</option>
            </select>
            <select value={source} onChange={e => setSource(e.target.value)} className="input h-9 w-auto py-1 pr-8 text-sm">
              <option value="">Every source</option>
              {Object.entries(SOURCE_LABELS).filter(([k]) => c.sources?.[k]).map(([k, label]) => (
                <option key={k} value={k}>{label} ({c.sources[k]})</option>
              ))}
            </select>
            <QuickSelect openingId={id} view={view} onPick={ids => setSelected(new Set(ids))} disabled={!c.screened} />
          </div>

          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-ink-900 px-3 py-2 text-sm text-white">
              <span className="mr-2 font-medium">{selected.size} selected</span>
              <button type="button" onClick={() => decide('shortlisted')} disabled={readOnly || !!busy} className="rounded-md bg-pass-600 px-3 py-1 font-medium hover:bg-pass-700 disabled:opacity-50">Shortlist</button>
              <button type="button" onClick={() => decide('rejected')} disabled={readOnly || !!busy} className="rounded-md bg-white/10 px-3 py-1 hover:bg-white/20 disabled:opacity-50">Not a fit</button>
              <button type="button" onClick={() => decide(null)} disabled={readOnly || !!busy} className="rounded-md bg-white/10 px-3 py-1 hover:bg-white/20 disabled:opacity-50">Clear mark</button>
              <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-white/70 hover:text-white">Deselect</button>
            </div>
          )}

          {list.error && <p className="text-sm text-fail-600">{list.error}</p>}

          {list.loading && !list.items.length ? (
            <p className="py-10 text-center text-sm text-ink-400">Loading applicants…</p>
          ) : !list.items.length ? (
            <p className="py-10 text-center text-sm text-ink-500">
              {c.total ? 'Nobody here matches.' : 'No applicants yet. Upload resumes above, or share an apply link.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="border-b border-ink-100 text-left text-2xs uppercase tracking-wide text-ink-400">
                    <th className="w-8 py-2 pl-1"><input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Select this page" /></th>
                    <th className="w-10 py-2">#</th>
                    <th className="py-2">Applicant</th>
                    <th className="w-44 py-2">Match</th>
                    <th className="py-2">Skills</th>
                    <th className="w-24 py-2">Source</th>
                    <th className="w-28 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {list.items.map(r => (
                    <tr key={r.id} className="cursor-pointer align-top hover:bg-ink-50/60" onClick={() => setOpenId(r.id)}>
                      <td className="py-3 pl-1" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name || r.email}`} />
                      </td>
                      <td className="py-3 font-mono text-xs tabular-nums text-ink-400">{r.rank ?? '–'}</td>
                      <td className="py-3 pr-3">
                        <p className="font-medium text-ink-900">{r.name || r.email || r.fileName || 'Applicant'}</p>
                        <p className="text-xs text-ink-500">
                          {[r.currentTitle, r.totalYears != null ? `${r.totalYears} yrs` : null].filter(Boolean).join(' · ') || r.email}
                        </p>
                        {r.summary && <p className="mt-1 line-clamp-2 max-w-md text-xs text-ink-500">{r.summary}</p>}
                      </td>
                      <td className="py-3 pr-3">
                        {r.status === 'screened' ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-display text-lg font-semibold tabular-nums text-ink-900">{r.score}</span>
                              <VerdictBadge verdict={r.verdict} />
                            </div>
                            <Meter percent={r.score} showTicks={false} tone={r.verdict === 'strong' ? 'green' : r.verdict === 'possible' ? 'yellow' : 'red'} />
                          </div>
                        ) : r.status === 'flagged' ? (
                          <Badge tone="yellow">Read it yourself</Badge>
                        ) : r.status === 'failed' ? (
                          <Badge tone="red">Could not read</Badge>
                        ) : (
                          <span className="text-xs text-ink-400">Screening…</span>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {r.matchedSkills.map(s => <span key={`m${s}`} className="rounded bg-pass-50 px-1.5 py-0.5 text-2xs text-pass-700">✓ {s}</span>)}
                          {r.missingSkills.map(s => <span key={`x${s}`} className="rounded bg-fail-50 px-1.5 py-0.5 text-2xs text-fail-700">✗ {s}</span>)}
                          {r.meetsMinYears === false && <span className="rounded bg-warn-50 px-1.5 py-0.5 text-2xs text-warn-700">Under min. experience</span>}
                          {r.flag === 'instructions' && <span className="rounded bg-warn-50 px-1.5 py-0.5 text-2xs text-warn-700">⚠ Text aimed at the AI</span>}
                        </div>
                      </td>
                      <td className="py-3 text-xs text-ink-600">{SOURCE_LABELS[r.source] || r.source}</td>
                      <td className="py-3">
                        {r.invitedTo ? <Badge tone="blue">Invited</Badge>
                          : r.decision === 'shortlisted' ? <Badge tone="green">Shortlisted</Badge>
                            : r.decision === 'rejected' ? <Badge tone="neutral">Not a fit</Badge>
                              : <span className="text-xs text-ink-300">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={list.page}
            pages={list.pages}
            total={list.total}
            pageSize={list.pageSize}
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        </div>
      </div>

      {openId && (
        <ApplicantDetail
          openingId={id}
          applicantId={openId}
          readOnly={readOnly}
          onClose={() => setOpenId(null)}
          onChanged={refreshAll}
        />
      )}
      {inviteOpen && <InviteExisting openingId={id} onClose={() => setInviteOpen(false)} />}
    </AppShell>
  );
}

/* ── Requirements ───────────────────────────────────────────────────────── */

function Requirements({ opening, onSaved, screened, onRescore, readOnly }) {
  const toast = useToast();
  const req = opening.requirements || {};
  const [editing, setEditing] = useState(false);
  const [mustHave, setMustHave] = useState('');
  const [niceToHave, setNiceToHave] = useState('');
  const [minYears, setMinYears] = useState('');
  const [saving, setSaving] = useState(false);
  const [offerRescore, setOfferRescore] = useState(false);
  const note = opening.requirementsNote;

  function startEdit() {
    setMustHave((req.mustHave || []).join(', '));
    setNiceToHave((req.niceToHave || []).join(', '));
    setMinYears(req.minYears ?? '');
    setEditing(true);
  }

  async function save() {
    setSaving(true);
    try {
      const next = await openingAPI.update(opening.id, {
        requirements: { mustHave, niceToHave, minYears: minYears === '' ? null : Number(minYears) },
      });
      onSaved({ ...opening, ...next });
      setEditing(false);
      if (next.requirementsChanged && screened > 0) setOfferRescore(true);
    } catch (err) {
      toast.error(errorMessage(err, 'The requirements could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  async function rescore() {
    setSaving(true);
    try {
      await openingAPI.rescreen(opening.id, 'all');
      setOfferRescore(false);
      await onRescore();
    } catch (err) {
      toast.error(errorMessage(err, 'Re-scoring could not be started.'));
    } finally {
      setSaving(false);
    }
  }

  const chips = (items, tone) => (items?.length
    ? items.map(s => <span key={s} className={`rounded-md px-2 py-0.5 text-xs ${tone}`}>{s}</span>)
    : <span className="text-xs text-ink-400">None</span>);

  return (
    <div className="card space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-ink-900">What every resume is scored on</h2>
          <p className="mt-0.5 text-xs text-ink-500">
            {note?.read === false ? note.reason : 'Read from your job description. Change anything that is not right.'}
          </p>
        </div>
        {!editing && <button type="button" onClick={startEdit} disabled={readOnly} className="btn-ghost btn-sm">Edit</button>}
      </div>

      {editing ? (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-700">Must-have skills <span className="font-normal text-ink-400">(comma separated)</span></span>
            <input className="input w-full" value={mustHave} onChange={e => setMustHave(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-700">Nice to have</span>
            <input className="input w-full" value={niceToHave} onChange={e => setNiceToHave(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-700">Minimum experience (years)</span>
            <input className="input w-32" type="number" min="0" max="40" step="0.5" value={minYears} onChange={e => setMinYears(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button size="sm" onClick={save} loading={saving}>Save</Button>
            <button type="button" onClick={() => setEditing(false)} className="btn-ghost btn-sm">Cancel</button>
          </div>
        </div>
      ) : (
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="mb-1 text-2xs uppercase tracking-wide text-ink-400">Must have</dt>
            <dd className="flex flex-wrap gap-1.5">{chips(req.mustHave, 'bg-cobalt-50 text-cobalt-800')}</dd>
          </div>
          <div>
            <dt className="mb-1 text-2xs uppercase tracking-wide text-ink-400">Nice to have</dt>
            <dd className="flex flex-wrap gap-1.5">{chips(req.niceToHave, 'bg-ink-50 text-ink-700')}</dd>
          </div>
          <div>
            <dt className="text-2xs uppercase tracking-wide text-ink-400">Minimum experience</dt>
            <dd className="text-ink-800">
              {req.minYears == null ? 'Not set' : `${req.minYears} year${req.minYears === 1 ? '' : 's'}`}
              {note?.inferred?.some(x => /years/i.test(x)) && <span className="ml-1 text-xs text-ink-400">(guessed from the description)</span>}
            </dd>
          </div>
        </dl>
      )}

      {offerRescore && (
        <Alert tone="info" title="The requirements changed">
          <p className="text-sm">The {screened} applicants already screened were scored against the old ones.</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={rescore} loading={saving}>Re-score all {screened}</Button>
            <button type="button" onClick={() => setOfferRescore(false)} className="btn-ghost btn-sm">Not now</button>
          </div>
        </Alert>
      )}
    </div>
  );
}

/* ── Apply links ────────────────────────────────────────────────────────── */

function ApplyLinks({ opening, counts }) {
  const [copied, setCopied] = useState('');
  const base = publicLink(`/apply/${opening.id}`);
  const linkFor = s => `${base}?src=${s}`;

  function copy(s) {
    navigator.clipboard.writeText(linkFor(s)).then(() => {
      setCopied(s);
      setTimeout(() => setCopied(''), 2000);
    }).catch(() => {});
  }

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-semibold text-ink-900">Apply links</h2>
        <p className="mt-0.5 text-xs text-ink-500">
          Paste one as the “apply on company website” link on your job post. Applicants upload their resume here, agree to it
          being screened, and join the list below. Each link records which site they came from.
        </p>
      </div>
      {opening.status === 'closed' && (
        <p className="rounded-lg bg-warn-50 px-3 py-2 text-xs text-warn-700">Applications are closed. These links now say the job has stopped taking applications.</p>
      )}
      <ul className="space-y-1.5">
        {LINK_SOURCES.map(s => (
          <li key={s} className="flex items-center gap-2 rounded-lg border border-ink-100 px-3 py-2">
            <span className="w-24 text-sm font-medium text-ink-800">{SOURCE_LABELS[s]}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-2xs text-ink-400">{linkFor(s)}</span>
            <span className="w-14 text-right text-xs tabular-nums text-ink-500">{counts[s] || 0}</span>
            <button type="button" onClick={() => copy(s)} className="btn-ghost btn-sm" aria-label={`Copy the ${SOURCE_LABELS[s]} link`}>
              {copied === s ? <CheckIcon className="text-pass-600" /> : <CopyIcon />}
            </button>
          </li>
        ))}
      </ul>
      <a href={linkFor('apply-link')} target="_blank" rel="noreferrer" className="inline-block text-xs text-cobalt-600 hover:underline">
        Open the apply page as an applicant sees it ↗
      </a>
    </div>
  );
}

/* ── Quick select ───────────────────────────────────────────────────────── */

function QuickSelect({ openingId, view, onPick, disabled }) {
  const toast = useToast();
  const [top, setTop] = useState('');
  const [minScore, setMinScore] = useState('');
  const [busy, setBusy] = useState(false);

  async function pick() {
    setBusy(true);
    try {
      const ids = await openingAPI.pickIds(openingId, {
        view,
        top: top || undefined,
        minScore: minScore === '' ? undefined : minScore,
      });
      onPick(ids);
      if (!ids.length) toast.error('Nobody matches that.');
    } catch (err) {
      toast.error(errorMessage(err, 'That selection could not be made.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ml-auto flex items-center gap-1.5 text-sm text-ink-600">
      <span>Select top</span>
      <input className="input h-9 w-16 py-1 text-center" type="number" min="1" value={top} onChange={e => setTop(e.target.value)} placeholder="N" disabled={disabled} />
      <span>with score ≥</span>
      <input className="input h-9 w-16 py-1 text-center" type="number" min="0" max="100" value={minScore} onChange={e => setMinScore(e.target.value)} placeholder="0" disabled={disabled} />
      <Button size="sm" variant="secondary" onClick={pick} loading={busy} disabled={disabled || (!top && minScore === '')}>Select</Button>
    </div>
  );
}

/* ── Invite to an existing assessment ───────────────────────────────────── */

function InviteExisting({ openingId, onClose }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { has } = usePlanFeatures();
  const [assessments, setAssessments] = useState(null);
  const [people, setPeople] = useState(null);
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    recruiterAPI.listAssessments().then(setAssessments).catch(() => setAssessments([]));
    openingAPI.shortlist(openingId)
      .then(({ people: p }) => setPeople((p || []).filter(x => x.email && !x.invitedTo)))
      .catch(() => setPeople([]));
  }, [openingId]);

  async function send() {
    setSending(true);
    const rows = people.map(p => ({ name: p.name || p.email.split('@')[0], email: p.email }));
    try {
      let invited = 0;
      if (has('bulk-invite')) {
        const r = await recruiterAPI.inviteBulk(target, rows);
        invited = r.queued || 0;
      } else {
        for (const p of rows) {
          // eslint-disable-next-line no-await-in-loop
          await recruiterAPI.inviteCandidate(target, p.name, p.email);
          invited += 1;
        }
      }
      await openingAPI.markInvited(openingId, target, rows.map(r => r.email)).catch(() => {});
      navigate(`/recruiter/assessments/${target}?invited=${invited}`);
    } catch (err) {
      toast.error(errorMessage(err, 'Those invitations could not be sent.'));
      setSending(false);
    }
  }

  const options = (assessments || []).filter(a => !a.expired);

  return (
    <Modal
      title="Invite the shortlist to an existing assessment"
      onClose={sending ? undefined : onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={sending} className="btn-secondary btn-sm">Cancel</button>
          <Button onClick={send} loading={sending} disabled={!target || !people?.length || sending}>
            <UsersIcon className="mr-1.5" /> Invite {people?.length || 0}
          </Button>
        </>
      )}
    >
      {!assessments || !people ? (
        <p className="text-sm text-ink-400">Loading…</p>
      ) : (
        <div className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-700">Assessment</span>
            <select className="input w-full" value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose one…</option>
              {options.map(a => <option key={a.id} value={a.id}>{a.position}</option>)}
            </select>
          </label>
          <div>
            <p className="mb-1 text-sm font-medium text-ink-700">{people.length} will be emailed a link</p>
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {people.map(p => (
                <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-ink-100 px-3 py-1.5 text-sm">
                  <span className="truncate font-medium text-ink-800">{p.name || p.email}</span>
                  <span className="truncate text-xs text-ink-400">{p.email}</span>
                  {p.score != null && <span className="font-mono text-xs tabular-nums text-ink-500">{p.score}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
