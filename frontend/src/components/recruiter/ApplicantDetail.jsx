import { useEffect, useState } from 'react';
import { openingAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { SOURCE_LABELS } from './ResumeUpload.jsx';
import { Badge, Button, Meter, Modal } from '../ui/index.jsx';

const VERDICT = {
  strong: { label: 'Strong match', tone: 'green' },
  possible: { label: 'Possible', tone: 'yellow' },
  weak: { label: 'Weak match', tone: 'red' },
};

export function VerdictBadge({ verdict }) {
  const v = VERDICT[verdict];
  return v ? <Badge tone={v.tone}>{v.label}</Badge> : null;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * One applicant: the score and the reasons for it, what was read from the
 * resume, and the resume text itself, so every claim can be checked against
 * the source.
 */
export default function ApplicantDetail({ openingId, applicantId, onClose, onChanged, readOnly }) {
  const toast = useToast();
  const [a, setA] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let alive = true;
    openingAPI.applicant(openingId, applicantId)
      .then(x => alive && setA(x))
      .catch(err => alive && setError(errorMessage(err, 'This applicant could not be loaded.')));
    return () => { alive = false; };
  }, [openingId, applicantId]);

  async function decide(decision) {
    setBusy(decision || 'clear');
    try {
      await openingAPI.decide(openingId, [applicantId], decision);
      setA(prev => ({ ...prev, decision }));
      onChanged?.();
    } catch (err) {
      toast.error(errorMessage(err, 'That could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  async function remove() {
    // eslint-disable-next-line no-alert
    if (!window.confirm('Remove this applicant and their resume text? Use this when someone asks for their data to be deleted.')) return;
    setBusy('remove');
    try {
      await openingAPI.removeApplicant(openingId, applicantId);
      onChanged?.();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, 'That applicant could not be removed.'));
      setBusy('');
    }
  }

  const s = a?.screening;
  const p = a?.profile;

  return (
    <Modal
      title={a ? (a.name || a.email || a.fileName || 'Applicant') : 'Applicant'}
      description={a ? [a.email, a.phone].filter(Boolean).join(' · ') : ''}
      onClose={onClose}
      size="xl"
      footer={a && (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={remove} disabled={readOnly || !!busy} className="btn-ghost btn-sm text-fail-600">Remove applicant</button>
          <div className="flex gap-2">
            {a.decision && (
              <button type="button" onClick={() => decide(null)} disabled={readOnly || !!busy} className="btn-ghost btn-sm">Clear mark</button>
            )}
            <Button size="sm" variant="secondary" onClick={() => decide('rejected')} loading={busy === 'rejected'} disabled={readOnly || !!busy || a.decision === 'rejected'}>
              Not a fit
            </Button>
            <Button size="sm" onClick={() => decide('shortlisted')} loading={busy === 'shortlisted'} disabled={readOnly || !!busy || a.decision === 'shortlisted'}>
              {a.decision === 'shortlisted' ? 'Shortlisted' : 'Shortlist'}
            </Button>
          </div>
        </div>
      )}
    >
      {error && <p className="text-sm text-fail-600">{error}</p>}
      {!a && !error && <p className="text-sm text-ink-400">Loading…</p>}
      {a && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
            <Badge tone="neutral">{SOURCE_LABELS[a.source] || a.source}</Badge>
            {a.fileName && <span>{a.fileName}</span>}
            <span>· Added {when(a.createdAt)}</span>
            {a.consentAt && <span>· Agreed to screening {when(a.consentAt)}</span>}
            {a.invitedTo && <Badge tone="blue">Invited to an assessment</Badge>}
            {a.decision === 'shortlisted' && <Badge tone="green">Shortlisted</Badge>}
            {a.decision === 'rejected' && <Badge tone="neutral">Not a fit</Badge>}
          </div>

          {a.flag === 'instructions' && a.status === 'screened' && (
            <p className="rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn-700">
              ⚠ This resume contains text written to instruct the AI screener. It was scored on its content anyway; check it before deciding.
            </p>
          )}
          {a.status !== 'screened' || !s ? (
            <p className={`rounded-lg px-3 py-2 text-sm ${a.status === 'flagged' ? 'bg-warn-50 text-warn-700' : 'bg-ink-50 text-ink-600'}`}>
              {a.status === 'failed' || a.status === 'flagged' ? a.error : 'This resume is still being read and scored.'}
            </p>
          ) : (
            <section className="grid gap-4 rounded-xl border border-violet-100 bg-violet-50/40 p-4 sm:grid-cols-[180px_1fr]">
              <div>
                <Badge tone="ai">Scored by AI</Badge>
                <p className="mt-2 font-display text-4xl font-semibold tabular-nums text-ink-900">{s.score}<span className="text-base text-ink-400">/100</span></p>
                <div className="mt-1"><VerdictBadge verdict={s.verdict} /></div>
                <Meter className="mt-2" percent={s.score} showTicks={false} tone={s.verdict === 'strong' ? 'green' : s.verdict === 'possible' ? 'yellow' : 'red'} />
              </div>
              <div className="space-y-3">
                {s.summary && <p className="text-sm text-ink-800">{s.summary}</p>}
                <div className="flex flex-wrap gap-1">
                  {s.matchedSkills.map(x => <span key={`m${x}`} className="rounded bg-pass-50 px-1.5 py-0.5 text-xs text-pass-700">✓ {x}</span>)}
                  {s.missingSkills.map(x => <span key={`x${x}`} className="rounded bg-fail-50 px-1.5 py-0.5 text-xs text-fail-700">✗ {x}</span>)}
                </div>
                <p className="text-xs text-ink-500">
                  {p?.totalYears != null ? `${p.totalYears} years of experience` : 'Experience not dated'}
                  {s.relevantYears != null ? `, ${s.relevantYears} relevant to this job` : ''}
                  {s.meetsMinYears === false && <span className="ml-1 font-medium text-warn-700">· under the minimum you set</span>}
                </p>
                <p className="text-2xs text-ink-400">Scored without the name, contact details, location or schools. The score orders the list; you decide.</p>
              </div>
            </section>
          )}

          {s && (s.strengths.length > 0 || s.concerns.length > 0) && (
            <section className="grid gap-4 sm:grid-cols-2">
              <Points title="Strengths" items={s.strengths} tone="text-pass-700" />
              <Points title="Concerns" items={s.concerns} tone="text-fail-700" />
            </section>
          )}

          {p && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-ink-900">From the resume</h3>
              {p.currentTitle && <p className="text-sm text-ink-700">{p.currentTitle}{p.location ? ` · ${p.location}` : ''}</p>}
              {p.experience.length > 0 && (
                <ul className="space-y-2">
                  {p.experience.map((r, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={i} className="rounded-lg border border-ink-100 px-3 py-2">
                      <p className="text-sm font-medium text-ink-800">{r.title}{r.company ? ` · ${r.company}` : ''}</p>
                      <p className="text-2xs text-ink-400">{[r.start, r.end].filter(Boolean).join(' – ')}</p>
                      {r.highlights.length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink-600">
                          {r.highlights.map((h, j) => <li key={j}>{h}</li>)}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {p.education.length > 0 && (
                <p className="text-sm text-ink-700">
                  {p.education.map(e => [e.degree, e.field, e.institution, e.year].filter(Boolean).join(', ')).join(' · ')}
                </p>
              )}
              {p.skills.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {p.skills.map(x => <span key={x} className="rounded bg-ink-50 px-1.5 py-0.5 text-xs text-ink-600">{x}</span>)}
                </div>
              )}
              {p.projects.length > 0 && (
                <ul className="space-y-1 text-xs text-ink-600">
                  {p.projects.map((x, i) => <li key={i}><span className="font-medium text-ink-800">{x.name}</span>{x.summary ? ` — ${x.summary}` : ''}</li>)}
                </ul>
              )}
            </section>
          )}

          <details className="rounded-lg border border-ink-100">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink-700">Resume text</summary>
            <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap border-t border-ink-100 px-3 py-2 font-sans text-xs text-ink-600">{a.resumeText}</pre>
          </details>
        </div>
      )}
    </Modal>
  );
}

function Points({ title, items, tone }) {
  return (
    <div>
      <h3 className={`mb-1.5 text-sm font-semibold ${tone}`}>{title}</h3>
      {items.length ? (
        <ul className="space-y-2">
          {items.map((x, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className="text-sm text-ink-800">
              {x.point}
              {x.evidence && <p className="mt-0.5 border-l-2 border-ink-100 pl-2 text-xs italic text-ink-500">“{x.evidence}”</p>}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-ink-400">None noted.</p>}
    </div>
  );
}
