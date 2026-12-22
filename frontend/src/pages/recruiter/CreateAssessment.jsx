import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useLocation, useSearchParams, useParams } from 'react-router-dom';
import { recruiterAPI, openingAPI } from '../../api.js';
import { extractPdfText } from '../../lib/readDocument.js';
import QuestionReview from '../../components/recruiter/QuestionReview.jsx';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { usePlanFeatures } from '../../lib/planFeatures.js';
import { ReadOnlyNotice } from '../../components/recruiter/AccountStatusBanner.jsx';
import AppShell, { PageBack } from '../../components/recruiter/AppShell.jsx';
import InvitePanel from '../../components/recruiter/InvitePanel.jsx';
import UpgradeNotice from '../../components/common/UpgradeNotice.jsx';
import { LoadingScreen, EmptyState } from '../../components/ui/index.jsx';
import { salesHref } from '../../config/brand.js';

// A trial that has used its roles, or a licence that is not running, has one
// fix: talk to us. Anything else carries its own link, if any.
const LICENCE_CODES = new Set(['TRIAL_ROLE_LIMIT', 'LICENCE_INACTIVE']);
function licenceFix(data) {
  if (!data) return null;
  if (LICENCE_CODES.has(data.code)) return salesHref;
  return data.upgradeUrl || null;
}

// Inside AppShell like every other recruiter screen. The form, its validation
// and the job-description flow are untouched; only the header and the page
// container changed.

const TIME_OPTIONS = [
  { label: '30 seconds', value: 30 },
  { label: '45 seconds', value: 45 },
  { label: '1 minute', value: 60 },
  { label: '90 seconds', value: 90 },
  { label: '2 minutes', value: 120 },
];

const CODE_TIME_OPTIONS = [
  { label: '15 minutes', value: 900 },
  { label: '30 minutes', value: 1800 },
  { label: '45 minutes', value: 2700 },
  { label: '60 minutes', value: 3600 },
];

const CASE_TIME_OPTIONS = [
  { label: '15 minutes', value: 900 },
  { label: '30 minutes', value: 1800 },
  { label: '45 minutes', value: 2700 },
  { label: '60 minutes', value: 3600 },
  { label: '90 minutes', value: 5400 },
];

const WRITTEN_TIME_OPTIONS = [
  { label: '2 minutes', value: 120 },
  { label: '3 minutes', value: 180 },
  { label: '5 minutes', value: 300 },
  { label: '8 minutes', value: 480 },
  { label: '10 minutes', value: 600 },
];

const MAX_YEARS = 40;

function newMcqSkill() {
  return { type: 'mcq', name: '', focusArea: '', timePerQuestion: 60, count: 10, difficulty: { easy: 3, medium: 4, hard: 3 } };
}
function newCodeSkill() {
  return { type: 'code', name: '', timeLimit: 2700, challengeCount: 3 };
}
function newCaseSkill() {
  return { type: 'case', name: '', focusArea: '', timeLimit: 1800, caseCount: 1 };
}
function newWrittenSkill() {
  return { type: 'written', name: '', focusArea: '', timePerQuestion: 300, questionCount: 3 };
}

const diffSum = d => (Number(d?.easy) || 0) + (Number(d?.medium) || 0) + (Number(d?.hard) || 0);

// Split a question count roughly 30% easy / 40% medium / 30% hard so it always sums exactly.
function balancedSplit(c0) {
  const c = Math.max(0, Number(c0) || 0);
  const easy = Math.round(c * 0.3);
  const hard = Math.round(c * 0.3);
  return { easy, medium: Math.max(0, c - easy - hard), hard };
}

/** A stored skill as a form row. `from` tells the server which skill it was, so its questions can be kept. */
function skillFromTopic(t, from) {
  const weight = Number.isInteger(t.weight) ? t.weight : '';
  const n = Number(t.questionCount) || 0;
  if (t.type === 'code') return { type: 'code', name: t.name, timeLimit: t.timeLimit || 2700, challengeCount: n || 1, weight, from };
  if (t.type === 'case') {
    return { type: 'case', name: t.name, focusArea: t.focusArea || '', timeLimit: t.timeLimit || 1800, caseCount: n || 1, weight, from };
  }
  if (t.type === 'written') {
    return { type: 'written', name: t.name, focusArea: t.focusArea || '', timePerQuestion: t.timePerQuestion || 300, questionCount: n || 1, weight, from };
  }
  const stored = t.difficulty && diffSum(t.difficulty) ? t.difficulty : null;
  const difficulty = stored
    ? { easy: Number(stored.easy) || 0, medium: Number(stored.medium) || 0, hard: Number(stored.hard) || 0 }
    : balancedSplit(n);
  return {
    type: 'mcq', name: t.name, focusArea: t.focusArea || '', timePerQuestion: t.timePerQuestion || 60,
    count: diffSum(difficulty) || n, difficulty, weight, from,
  };
}

/** What decides a skill's questions - not its time or weightage. */
function questionKey(k) {
  const type = k.type || 'mcq';
  const amount = type === 'mcq'
    ? ['easy', 'medium', 'hard'].map(l => Number(k.difficulty?.[l]) || 0)
    : Number(type === 'code' ? k.challengeCount : type === 'case' ? k.caseCount : k.questionCount) || 0;
  return JSON.stringify([type, k.name.trim().toLowerCase(), type === 'code' ? '' : (k.focusArea || '').trim(), amount]);
}

/** An ISO instant as the value a datetime-local input shows, in the recruiter's own time zone. */
function toLocalInput(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const JD_MAX_CHARS = 12000;

// PDF text is read in the browser by lib/readDocument.js, which the resume
// upload on a job opening shares.

function yearLabel(y) {
  if (y === 0) return 'Fresher (< 1 year)';
  return `${y} year${y === 1 ? '' : 's'}`;
}

// One skill = one competency = one topic sent to the backend. The recruiter
// picks how it is tested - MCQ, a coding challenge, a case study, or an
// essay - and how much of the final score it carries.
const TEST_TYPES = [
  { id: 'mcq', label: 'MCQ', on: 'bg-cobalt-600 text-white border-cobalt-600', hover: 'hover:border-cobalt-200' },
  { id: 'code', label: 'Code Challenge', on: 'bg-violet-600 text-white border-violet-600', hover: 'hover:border-violet-200' },
  { id: 'case', label: 'Case Study', on: 'bg-emerald-600 text-white border-emerald-600', hover: 'hover:border-emerald-200' },
  { id: 'written', label: 'Essay', on: 'bg-amber-600 text-white border-amber-600', hover: 'hover:border-amber-200' },
];

const FACTORY = { mcq: newMcqSkill, code: newCodeSkill, case: newCaseSkill, written: newWrittenSkill };

function WeightField({ value, onChange }) {
  return (
    <div>
      <label className="label">Weightage</label>
      <div className="relative">
        <input
          type="number"
          min="0"
          max="100"
          value={value ?? ''}
          onChange={e => onChange(e.target.value === '' ? '' : Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))}
          className="input pr-8"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-400">%</span>
      </div>
    </div>
  );
}

function FocusField({ value, onChange, placeholder, disabled = false }) {
  return (
    <div>
      <label className="label">
        Focus Area <span className="text-ink-400 font-normal">(optional)</span>
      </label>
      <input type="text" value={value || ''} onChange={e => onChange(e.target.value)} placeholder={placeholder} className="input" disabled={disabled} />
    </div>
  );
}

function SkillRow({ skill, index, onChange, onWeight, onRemove, canRemove, locked = false }) {
  const type = skill.type || 'mcq';
  const sum = diffSum(skill.difficulty);
  const count = Number(skill.count) || 0;
  const matches = sum === count;
  const remaining = count - sum;

  function setType(next) {
    // Swap to a fresh skill of the chosen type, keeping the name and weightage.
    onChange(index, { ...FACTORY[next](), name: skill.name, weight: skill.weight, from: skill.from });
  }
  const setField = (field, value) => onChange(index, { ...skill, [field]: value });
  const setDiff = (level, value) =>
    onChange(index, { ...skill, difficulty: { ...skill.difficulty, [level]: Math.max(0, Number(value) || 0) } });

  // Split the count roughly 30% easy / 40% medium / 30% hard so it always sums exactly.
  function balancedDifficulty(c0) {
    const c = Math.max(0, Number(c0) || 0);
    const easy = Math.round(c * 0.3);
    const hard = Math.round(c * 0.3);
    const medium = Math.max(0, c - easy - hard);
    return { easy, medium, hard };
  }
  // Entering or changing the question count auto-distributes it across the three
  // difficulty levels. The recruiter can still fine-tune each level afterwards.
  function setCount(value) {
    const c = Math.max(0, Number(value) || 0);
    onChange(index, { ...skill, count: c, difficulty: balancedDifficulty(c) });
  }

  const weight = <WeightField value={skill.weight} onChange={w => onWeight(index, w)} />;

  return (
    <div className="flex items-start gap-3 p-4 bg-ink-50 rounded-lg border border-ink-200">
      <div className="flex-shrink-0 w-6 h-6 bg-cobalt-600 text-white rounded-full flex items-center justify-center text-xs font-bold mt-2">
        {index + 1}
      </div>
      <div className="flex-1 space-y-3">
        {/* Test type */}
        <div className="flex flex-wrap gap-2">
          {TEST_TYPES.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              disabled={locked}
              className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
                type === t.id ? t.on : `bg-white text-ink-600 border-ink-200 ${t.hover}`
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Skill</label>
            <input
              type="text"
              value={skill.name}
              onChange={e => setField('name', e.target.value)}
              disabled={locked}
              placeholder={type === 'case' || type === 'written'
                ? 'e.g., CRM, Team Leadership, Customer Handling'
                : 'e.g., JavaScript, React, SQL'}
              className="input"
            />
          </div>
          {type === 'code' && (
            <div>
              <label className="label">Time Limit</label>
              <select value={skill.timeLimit || 2700} onChange={e => setField('timeLimit', Number(e.target.value))} className="input" disabled={locked}>
                {CODE_TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}
          {type === 'case' && (
            <div>
              <label className="label">Time Limit</label>
              <select value={skill.timeLimit || 1800} onChange={e => setField('timeLimit', Number(e.target.value))} className="input" disabled={locked}>
                {CASE_TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}
          {type === 'written' && (
            <div>
              <label className="label">Time per Answer</label>
              <select value={skill.timePerQuestion || 300} onChange={e => setField('timePerQuestion', Number(e.target.value))} className="input" disabled={locked}>
                {WRITTEN_TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}
          {type === 'mcq' && (
            <div>
              <label className="label">Time per Question</label>
              <select value={skill.timePerQuestion} onChange={e => setField('timePerQuestion', Number(e.target.value))} className="input" disabled={locked}>
                {TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}
        </div>

        {type === 'code' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="label">Number of Challenges</label>
              <input
                type="number" min="1" max="10"
                value={skill.challengeCount}
                onChange={e => setField('challengeCount', Math.max(1, Number(e.target.value) || 1))}
                disabled={locked}
                className="input"
              />
            </div>
            {weight}
          </div>
        )}

        {type === 'case' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Number of Case Studies</label>
                <select value={skill.caseCount || 1} onChange={e => setField('caseCount', Number(e.target.value))} className="input" disabled={locked}>
                  {[1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              {weight}
            </div>
            <FocusField
              value={skill.focusArea}
              onChange={v => setField('focusArea', v)}
              disabled={locked}
              placeholder="e.g., lead conversion for vehicle loans, handling a falling sales month"
            />
          </>
        )}

        {type === 'written' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Number of Questions</label>
                <input
                  type="number" min="1" max="10"
                  value={skill.questionCount}
                  onChange={e => setField('questionCount', Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                  disabled={locked}
                  className="input"
                />
              </div>
              {weight}
            </div>
            <FocusField
              value={skill.focusArea}
              onChange={v => setField('focusArea', v)}
              disabled={locked}
              placeholder="e.g., working under pressure, explaining KYC to a customer"
            />
          </>
        )}

        {type === 'mcq' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Number of Questions</label>
                <input type="number" min="1" max="60" value={skill.count} onChange={e => setCount(e.target.value)} className="input" disabled={locked} />
              </div>
              {weight}
            </div>

            <div>
              <FocusField
                value={skill.focusArea}
                onChange={v => setField('focusArea', v)}
              disabled={locked}
                placeholder="e.g., async/await & decorators - or describe what to emphasise"
              />
              <p className="text-xs text-ink-500 mt-1">Steers the AI toward specific topics within this skill.</p>
            </div>

            <div>
              <label className="label">Difficulty breakdown</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {['easy', 'medium', 'hard'].map(level => (
                  <div key={level}>
                    <span className="block text-[11px] text-ink-500 capitalize mb-1">{level}</span>
                    <input
                      type="number" min="0" max="60"
                      value={skill.difficulty[level]}
                      onChange={e => setDiff(level, e.target.value)}
                      disabled={locked}
                      className="input py-1.5"
                    />
                  </div>
                ))}
              </div>
              <p
                className={`text-xs mt-1.5 ${
                  matches ? 'text-pass-600' : remaining > 0 ? 'text-warn-600' : 'text-fail-600'
                }`}
              >
                {matches
                  ? `✓ ${sum} of ${count} question${count !== 1 ? 's' : ''} assigned`
                  : remaining > 0
                    ? `${sum} of ${count} assigned - ${remaining} left to distribute`
                    : `${sum} assigned - ${-remaining} over the ${count} you set`}
              </p>
            </div>
          </>
        )}
      </div>
      {canRemove && !locked && (
        <button
          type="button"
          onClick={() => onRemove(index)}
          className="flex-shrink-0 text-ink-400 hover:text-fail-500 transition-colors mt-2 text-lg"
        >
          ×
        </button>
      )}
    </div>
  );
}

/** 100 split as evenly as whole numbers allow: 3 skills -> 34, 33, 33. */
function equalWeights(n) {
  if (n <= 0) return [];
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

export default function CreateAssessment() {
  const navigate = useNavigate();
  // Opened as /recruiter/assessments/:id/edit, this is the same form filled
  // in from that assessment, and saving changes it instead of creating one.
  const { id: editId } = useParams();
  const editing = !!editId;
  const [original, setOriginal] = useState(null);   // what the form was filled in with
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  // Write every question again with the chosen AI, not only the changed skills.
  const [regenerateAll, setRegenerateAll] = useState(false);
  const [busyText, setBusyText] = useState(null);   // the overlay's words while it shows
  const started = original?.started || 0;
  const paperLocked = editing && started > 0;
  const [position, setPosition] = useState('');
  const [yearsOfExperience, setYearsOfExperience] = useState(3);
  const [instructions, setInstructions] = useState('');
  const [passingScore, setPassingScore] = useState('');
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [skills, setSkills] = useState([newMcqSkill()]);
  const [expiresAt, setExpiresAt] = useState('');
  // Off by default: everybody sits the same paper unless asked otherwise.
  const [varyQuestions, setVaryQuestions] = useState(false);
  const [windowOpensAt, setWindowOpensAt] = useState('');
  const [windowClosesAt, setWindowClosesAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The page behind the "Generating" overlay must not scroll while it shows.
  useEffect(() => {
    if (!loading) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [loading]);
  // A plan limit is not the same kind of failure as a validation slip - it has
  // a fix the recruiter can act on, so the message carries a link to it.
  const [upgradeUrl, setUpgradeUrl] = useState(null);
  // Which AI writes the questions. Only providers the server has a key for are
  // offered; the list comes back with the default first.
  const [aiProviders, setAiProviders] = useState([]);
  const [aiProvider, setAiProvider] = useState('');
  // The generated draft under review. Set means the review screen is open.
  const [reviewDraft, setReviewDraft] = useState(null);

  // Opened from the pipeline as the next round of another assessment: the
  // role is carried over and the shortlisted candidates are invited on publish.
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const nextRoundFrom = searchParams.get('nextRoundFrom') || '';
  const [nextRound, setNextRound] = useState(null);   // { id, position, number, candidates }
  const [nextRoundError, setNextRoundError] = useState('');

  useEffect(() => {
    if (!nextRoundFrom) return undefined;
    let alive = true;
    const wanted = Array.isArray(location.state?.sessionIds) ? new Set(location.state.sessionIds) : null;
    recruiterAPI.getAssessment(nextRoundFrom)
      .then((src) => {
        if (!alive) return;
        const candidates = (src.sessions || [])
          .filter(s => s.status === 'completed' && s.decision === 'shortlisted' && !s.advancedTo
            && (!wanted || wanted.has(s.id)))
          .map(s => ({ sessionId: s.id, name: s.candidateName, email: s.candidateEmail }));
        setNextRound({ id: src.id, position: src.position, number: (src.round?.number || 1) + 1, candidates });
        setPosition(prev => prev || src.position || '');
        if (Number.isFinite(Number(src.yearsOfExperience)) && src.yearsOfExperience !== null) {
          setYearsOfExperience(Number(src.yearsOfExperience));
        }
      })
      .catch(() => { if (alive) setNextRoundError('The previous round could not be loaded, so nobody will be invited automatically.'); });
    return () => { alive = false; };
    // location.state is read once, when the page opens from the pipeline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextRoundFrom]);

  // Opened from a job opening: its description builds the assessment, and
  // the applicants shortlisted there are already on the invite list.
  const fromOpening = searchParams.get('fromOpening') || '';
  const [opening, setOpening] = useState(null);   // { id, title, invitedFrom: number }
  const [openingError, setOpeningError] = useState('');

  useEffect(() => {
    if (!fromOpening || editId) return undefined;
    let alive = true;
    Promise.all([openingAPI.get(fromOpening), openingAPI.shortlist(fromOpening)])
      .then(([o, { people }]) => {
        if (!alive) return;
        const wanted = Array.isArray(location.state?.applicantIds) ? new Set(location.state.applicantIds) : null;
        const rows = (people || [])
          .filter(p => p.email && !p.invitedTo && (!wanted || wanted.has(p.id)))
          .map(p => ({ name: p.name || p.email.split('@')[0], email: p.email }));
        setOpening({ id: o.id, title: o.title, invitedFrom: rows.length });
        setPosition(prev => prev || o.title || '');
        setCandidateRows(rows);
        const jd = String(o.description || '').slice(0, JD_MAX_CHARS);
        if (jd.trim().length >= 30) {
          setJobDescription(jd);
          setJdFileName(`Job opening: ${o.title}`);
          setSkills(prev => prev.filter(k => k.name.trim()));
          autofillFrom(jd);
        }
      })
      .catch(() => { if (alive) setOpeningError('The job opening could not be loaded, so its shortlist was not added.'); });
    return () => { alive = false; };
    // location.state is read once, when the page opens from the job opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromOpening]);

  useEffect(() => {
    let alive = true;
    recruiterAPI.aiProviders()
      .then(({ providers, defaultProvider }) => {
        if (!alive) return;
        setAiProviders(providers || []);
        setAiProvider(prev => ((providers || []).some(p => p.id === prev) ? prev : defaultProvider || providers?.[0]?.id || ''));
      })
      .catch(() => { /* the server falls back to its default if none is sent */ });
    return () => { alive = false; };
  }, []);

  const { has, lacks, planName } = usePlanFeatures();
  const lacksWindow = lacks('timed-window');

  // Checked here as well as on the server so the recruiter finds out before
  // waiting a minute for question generation only to be told the end is before
  // the start.
  const windowProblem = (() => {
    if (lacksWindow) return '';
    if (!windowOpensAt && !windowClosesAt) return '';
    if (!windowOpensAt || !windowClosesAt) return 'Set both a start and an end, or leave both blank.';
    if (new Date(windowClosesAt) <= new Date(windowOpensAt)) return 'The window must end after it starts.';
    const unchanged = editing && original && windowOpensAt === original.opensAt && windowClosesAt === original.closesAt;
    if (!unchanged && new Date(windowClosesAt) <= new Date()) return 'That window has already closed. Pick a time in the future.';
    return '';
  })();

  // Job description (optional). When a PDF is uploaded it is read into the form
  // (title, seniority, suggested skills) and sent along so it steers the skill
  // questions. It is not a separate block of questions: the suggested skills
  // already cover the role.
  const [jobDescription, setJobDescription] = useState('');
  const [jdFileName, setJdFileName] = useState('');
  const [jdParsing, setJdParsing] = useState(false);
  const [jdError, setJdError] = useState('');
  const [jdPasteMode, setJdPasteMode] = useState(false);
  const [jdPasteText, setJdPasteText] = useState('');
  // The draft the JD was read into: what was filled in, what had to be guessed,
  // and whether reading it worked at all. Shown so the recruiter can see which
  // values came from the description and which the model inferred.
  const [draft, setDraft] = useState(null);
  // Rows parsed from a spreadsheet, invited the moment the assessment exists.
  const [candidateRows, setCandidateRows] = useState([]);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState('');
  // Creating an assessment is the one thing this whole screen does, so a
  // read-only account gets told that up front rather than after filling the
  // form in. The API refuses the POST either way.
  const { readOnly } = useAccountStatus();

  const hasJd = !!jobDescription;

  const sumOf = (type, field) => skills.reduce((s, k) => ((k.type || 'mcq') === type ? s + (Number(k[field]) || 0) : s), 0);
  const mcqTotal = sumOf('mcq', 'count');
  const codeTotal = sumOf('code', 'challengeCount');
  const caseTotal = sumOf('case', 'caseCount');
  const writtenTotal = sumOf('written', 'questionCount');

  // Weightage. Until the recruiter types one, the named skills share 100%
  // equally and re-share whenever one is added or removed; after that the
  // numbers are theirs, and "Split equally" hands them back.
  const [weightsTouched, setWeightsTouched] = useState(false);
  const namedKey = skills.map(k => (k.name.trim() ? '1' : '0')).join('');
  useEffect(() => {
    if (weightsTouched) return;
    setSkills((prev) => {
      const targets = prev.map((k, i) => (k.name.trim() ? i : -1)).filter(i => i >= 0);
      const use = targets.length ? targets : prev.map((_, i) => i);
      const shares = equalWeights(use.length);
      const next = prev.map((k, i) => {
        const at = use.indexOf(i);
        return { ...k, weight: at >= 0 ? shares[at] : '' };
      });
      return next.every((k, i) => k.weight === prev[i].weight) ? prev : next;
    });
  }, [namedKey, skills.length, weightsTouched]);

  const namedSkills = skills.filter(k => k.name.trim());
  const weightTotal = (namedSkills.length ? namedSkills : skills).reduce((s, k) => s + (Number(k.weight) || 0), 0);
  const updateWeight = (idx, weight) => {
    setWeightsTouched(true);
    setSkills(prev => prev.map((k, i) => (i === idx ? { ...k, weight } : k)));
  };

  const updateSkill = (idx, next) => setSkills(prev => prev.map((k, i) => (i === idx ? next : k)));
  const addSkill = () => setSkills(prev => [...prev, newMcqSkill()]);
  const removeSkill = idx => setSkills(prev => prev.filter((_, i) => i !== idx));

  useEffect(() => {
    if (!editId) return undefined;
    let alive = true;
    recruiterAPI.getAssessmentSummary(editId)
      .then((a) => {
        if (!alive) return;
        const filled = (a.topics || []).map((t, i) => skillFromTopic(t, i));
        const years = a.yearsOfExperience !== null && Number.isFinite(Number(a.yearsOfExperience)) ? Number(a.yearsOfExperience) : 3;
        const opensAt = a.window?.configured ? toLocalInput(a.window.opensAt) : '';
        const closesAt = a.window?.configured ? toLocalInput(a.window.closesAt) : '';
        setPosition(a.position || '');
        setYearsOfExperience(years);
        setInstructions(a.instructions || '');
        setPassingScore(a.passingScore === null || a.passingScore === undefined ? '' : String(a.passingScore));
        setCameraEnabled(a.cameraEnabled !== false);
        setExpiresAt(a.expiresAt ? toLocalInput(a.expiresAt) : '');
        setVaryQuestions(a.varyQuestions === true);
        setWindowOpensAt(opensAt);
        setWindowClosesAt(closesAt);
        setSkills(filled);
        // The stored weightage is the recruiter's; it is not split again.
        setWeightsTouched(true);
        if (a.aiProvider) setAiProvider(prev => a.aiProvider || prev);
        setOriginal({
          years, varied: a.varyQuestions === true, opensAt, closesAt, skills: filled,
          started: a.sessionCount || 0, aiProvider: a.aiProvider || '',
        });
      })
      .catch((err) => { if (alive) setLoadError(err.response?.data?.error || 'This assessment could not be loaded.'); });
    return () => { alive = false; };
  }, [editId]);

  /** Whether the form changes any skill's questions, so they must be generated and reviewed. */
  function changesQuestions(filled) {
    if (!original) return false;
    if (regenerateAll) return true;
    if (Number(yearsOfExperience) !== original.years || varyQuestions !== original.varied) return true;
    if (filled.length !== original.skills.length) return true;
    return filled.some((k, i) => k.from !== i || questionKey(k) !== questionKey(original.skills[i]));
  }

  async function handleJdFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // let the same file be re-selected after removal
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      return setJdError('Please upload a PDF file.');
    }
    if (file.size > 10 * 1024 * 1024) return setJdError('That PDF is over 10 MB - please upload a smaller one.');
    setJdError('');
    setJdParsing(true);
    try {
      const raw = await extractPdfText(file);
      const clean = raw.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (clean.length < 30) {
        setJdError('Could not read text from this PDF. If it is a scan or image, please upload a text-based PDF.');
      } else {
        const jd = clean.slice(0, JD_MAX_CHARS);
        setJobDescription(jd);
        setJdFileName(file.name);
        // The description suggests the skills - drop an untouched blank row so
        // the suggestions are not followed by an empty one.
        setSkills(prev => prev.filter(k => k.name.trim()));
        autofillFrom(jd);
      }
    } catch (err) {
      // Surfaced only in the console - the recruiter sees the message below -
      // but without this, a real failure (worker load, corrupt file) was
      // indistinguishable from "this PDF has no text layer".
      console.error('[JD PDF] extraction failed:', err);
      setJdError('Failed to read that PDF. Please try another file.');
    } finally {
      setJdParsing(false);
    }
  }

  // Fallback for PDFs with no extractable text layer (scans, or text converted
  // to outlines by some design tools) - lets the recruiter paste the JD
  // instead of being blocked entirely.
  function usePastedJd() {
    const clean = jdPasteText.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (clean.length < 30) return;
    const jd = clean.slice(0, JD_MAX_CHARS);
    setJobDescription(jd);
    setJdFileName('Pasted text');
    setJdPasteMode(false);
    setJdPasteText('');
    setJdError('');
    setSkills(prev => prev.filter(k => k.name.trim()));
    autofillFrom(jd);
  }

  function clearJd() {
    setJobDescription('');
    setJdFileName('');
    setJdError('');
    setJdPasteMode(false);
    setJdPasteText('');
    setDraft(null);
    setDraftError('');
    // Without a JD you need at least one skill - put a blank row back if empty.
    setSkills(prev => (prev.length === 0 ? [newMcqSkill()] : prev));
  }

  /**
   * Reads the description into the rest of the form.
   *
   * A draft, not a decision: every field it writes stays editable, and the
   * panel above says which values the model inferred rather than read. It runs
   * on upload because that is the moment the recruiter has given us everything
   * needed to fill the form - asking them to press a second button to get what
   * they clearly want is a step for its own sake.
   *
   * Only ever adds. A recruiter who typed a job title before uploading keeps
   * theirs, and skills they had already entered are kept alongside the ones the
   * description suggests. Overwriting someone's typing is the one thing an
   * autofill must not do.
   */
  async function autofillFrom(text) {
    setDrafting(true);
    setDraftError('');
    setDraft(null);
    try {
      const { draft: proposal } = await recruiterAPI.draftFromJd(text, position.trim());

      if (!position.trim() && proposal.position) setPosition(proposal.position);
      if (Number.isFinite(proposal.yearsOfExperience)) setYearsOfExperience(proposal.yearsOfExperience);

      if (proposal.skills?.length) {
        const suggested = proposal.skills.map(s => ({
          type: 'mcq',
          name: s.name,
          focusArea: s.focusArea || '',
          timePerQuestion: s.timePerQuestion,
          count: s.questionCount,
          difficulty: s.difficulty,
        }));
        // Anything the recruiter had already named wins; a suggestion for the
        // same skill is dropped rather than duplicated.
        setSkills((prev) => {
          const kept = prev.filter(k => k.name.trim());
          const taken = new Set(kept.map(k => k.name.trim().toLowerCase()));
          return [...kept, ...suggested.filter(s => !taken.has(s.name.toLowerCase()))];
        });
      }

      setDraft(proposal);
    } catch (err) {
      const data = err.response?.data;
      // Never fatal. The description is still sent with the form and still
      // steers question generation, so a failed read costs the autofill and
      // nothing else - and saying so stops it looking like the upload failed.
      setDraftError(
        data?.error
        || 'That job description could not be read automatically. Fill the form in below - '
          + 'the description is still used when the questions are generated.'
      );
      if (data?.draft) setDraft(data.draft);
    } finally {
      // Questions come from skills only, so never leave the list empty - a
      // failed read or a description with no suggestions gets a blank row to
      // fill in.
      setSkills(prev => (prev.length === 0 ? [newMcqSkill()] : prev));
      setDrafting(false);
    }
  }

  async function handleSubmit(e, { review = false } = {}) {
    e.preventDefault();
    setError('');
    setUpgradeUrl(null);

    if (readOnly) {
      return setError(
        `This account is read-only (no running licence), so assessments cannot be ${editing ? 'changed' : 'created'}. `
        + 'Renew the licence and creating switches back on straight away.'
      );
    }

    if (!position.trim()) return setError('Please enter a position title');
    if (windowProblem) return setError(windowProblem);

    // Blank skill rows are "not added". Every question comes from a skill; the
    // job description, when there is one, steers them rather than adding its own.
    const filledSkills = skills.filter(k => k.name.trim());

    if (filledSkills.length === 0) {
      return setError(
        hasJd
          ? 'Add at least one skill to assess - name one below, or press "Read it again" to have the description suggest them.'
          : 'Add at least one skill, or upload a job description to have the skills suggested.'
      );
    }

    // Each named MCQ skill's easy + medium + hard must equal its question count.
    for (const k of filledSkills) {
      const who = k.name.trim();
      if (k.type === 'case' || k.type === 'written') continue;
      if (k.type === 'code') {
        if (!k.challengeCount || k.challengeCount < 1) return setError(`${who}: choose at least 1 challenge`);
        continue;
      }
      const count = Number(k.count) || 0;
      const sum = diffSum(k.difficulty);
      if (count < 1) return setError(`${who}: set a question count of at least 1`);
      if (sum !== count) {
        return setError(`${who}: easy + medium + hard (${sum}) must equal the question count (${count})`);
      }
    }

    // Weightage: the named skills' shares must make 100%. Untouched, they
    // are an equal split of exactly that. An assessment made before weightage
    // existed may stay without it: every question then counts the same.
    const unweighted = editing && filledSkills.every(k => k.weight === '' || k.weight === null || k.weight === undefined);
    const weights = unweighted
      ? null
      : weightsTouched
        ? filledSkills.map(k => Number(k.weight) || 0)
        : equalWeights(filledSkills.length);
    const weightSum = weights ? weights.reduce((s, w) => s + w, 0) : 100;
    if (weightSum !== 100) {
      return setError(`The skill weightages add up to ${weightSum}%. Make them add up to exactly 100%.`);
    }

    // datetime-local gives a wall-clock time with no zone; sent as an instant
    // so the link expires at the hour the recruiter picked, wherever the
    // server runs.
    const expiry = expiresAt ? new Date(expiresAt).toISOString() : null;
    const windowValue = windowOpensAt && windowClosesAt
      ? { opensAt: new Date(windowOpensAt).toISOString(), closesAt: new Date(windowClosesAt).toISOString() }
      : null;

    if (editing) return saveEdits({ filledSkills, weights, expiry, windowValue, review });

    setBusyText(null);
    setLoading(true);
    try {
      const topics = filledSkills.map((k, i) => {
        const base = { name: k.name.trim(), weight: weights[i] };
        const focusArea = k.focusArea?.trim() || undefined;
        if (k.type === 'code') return { ...base, type: 'code', timeLimit: k.timeLimit, challengeCount: k.challengeCount };
        if (k.type === 'case') return { ...base, type: 'case', timeLimit: k.timeLimit, caseCount: k.caseCount, focusArea };
        if (k.type === 'written') {
          return { ...base, type: 'written', timePerQuestion: k.timePerQuestion, questionCount: k.questionCount, focusArea };
        }
        return { ...base, type: 'mcq', timePerQuestion: k.timePerQuestion, focusArea, difficulty: { ...k.difficulty } };
      });
      // Step 1 of 2: generate a draft. Nothing is saved as an assessment and
      // no quota is spent until the recruiter publishes it from the review.
      const { draft: generated } = await recruiterAPI.createDraft({
        aiProvider: aiProvider || undefined,
        position: position.trim(),
        yearsOfExperience: Number(yearsOfExperience),
        instructions: instructions.trim() || undefined,
        passingScore: passingScore === '' ? undefined : Number(passingScore),
        jobDescription: jobDescription || undefined,
        cameraEnabled,
        topics,
        expiresAt: expiry,
        varyQuestions,
        // datetime-local gives a local wall-clock string with no zone. Sending
        // it as-is would have the server read 15:00 as 15:00 UTC - the drive
        // would open at the wrong hour for everyone. Converting here turns it
        // into the instant the recruiter actually picked.
        window: windowOpensAt && windowClosesAt
          ? {
              opensAt: new Date(windowOpensAt).toISOString(),
              closesAt: new Date(windowClosesAt).toISOString(),
            }
          : null,
      });
      setReviewDraft(generated);
      setLoading(false);
    } catch (err) {
      const data = err.response?.data;
      setError(data?.error || 'Failed to generate the questions. Try again, or pick another AI model.');
      setUpgradeUrl(licenceFix(data));
      setLoading(false);
    }
  }

  /** A form row as the topic the server reads. */
  function topicFrom(k, weight) {
    const base = { name: k.name.trim(), ...(weight === undefined ? {} : { weight }), ...(Number.isInteger(k.from) ? { from: k.from } : {}) };
    const focusArea = k.focusArea?.trim() || undefined;
    if (k.type === 'code') return { ...base, type: 'code', timeLimit: k.timeLimit, challengeCount: k.challengeCount };
    if (k.type === 'case') return { ...base, type: 'case', timeLimit: k.timeLimit, caseCount: k.caseCount, focusArea };
    if (k.type === 'written') return { ...base, type: 'written', timePerQuestion: k.timePerQuestion, questionCount: k.questionCount, focusArea };
    return { ...base, type: 'mcq', timePerQuestion: k.timePerQuestion, focusArea, difficulty: { ...k.difficulty } };
  }

  /**
   * Editing: settings alone are saved straight away. Anything that changes
   * the questions - or the "Review questions" button - opens the review,
   * where only changed skills have new questions.
   */
  async function saveEdits({ filledSkills, weights, expiry, windowValue, review }) {
    const windowChanged = !lacksWindow
      && (windowOpensAt !== original.opensAt || windowClosesAt !== original.closesAt);
    const changed = changesQuestions(filledSkills);
    if (paperLocked && changed) {
      return setError('Candidates have already started, so the skills and questions cannot change. Undo those changes to save the rest.');
    }

    if (!changed && !review) {
      setSaving(true);
      try {
        await recruiterAPI.updateAssessment(editId, {
          position: position.trim(),
          instructions: instructions.trim() || null,
          passingScore: passingScore === '' ? null : Number(passingScore),
          cameraEnabled,
          expiresAt: expiry,
          ...(windowChanged ? { window: windowValue } : {}),
          topics: filledSkills.map((k, i) => ({
            weight: weights ? weights[i] : '',
            ...(k.type === 'mcq' || k.type === 'written' ? { timePerQuestion: k.timePerQuestion } : { timeLimit: k.timeLimit }),
          })),
        });
        navigate(`/recruiter/assessments/${editId}?updated=1`);
      } catch (err) {
        const data = err.response?.data;
        setError(data?.error || 'Could not save the changes. Try again.');
        setUpgradeUrl(licenceFix(data));
        setSaving(false);
      }
      return undefined;
    }

    const model = aiProviders.find(p => p.id === aiProvider)?.label || 'AI';
    setBusyText(changed
      ? { title: `Generating questions with ${model}…`, detail: 'Only the skills you changed get new questions. You will review them next.' }
      : { title: 'Opening the questions…', detail: 'Nothing changes until you save.' });
    setLoading(true);
    try {
      const { draft: generated } = await recruiterAPI.editDraft(editId, {
        aiProvider: aiProvider || undefined,
        position: position.trim(),
        yearsOfExperience: Number(yearsOfExperience),
        instructions: instructions.trim() || undefined,
        passingScore: passingScore === '' ? undefined : Number(passingScore),
        cameraEnabled,
        topics: filledSkills.map((k, i) => topicFrom(k, weights ? weights[i] : undefined)),
        expiresAt: expiry,
        varyQuestions,
        regenerateAll,
        // Left out when unchanged, so a closed window is not checked again.
        ...(windowChanged ? { window: windowValue } : {}),
      });
      setReviewDraft(generated);
    } catch (err) {
      const data = err.response?.data;
      setError(data?.error || 'Could not open the questions. Try again, or pick another AI model.');
      setUpgradeUrl(licenceFix(data));
    } finally {
      setLoading(false);
    }
    return undefined;
  }

  /** Step 2 of 2: the reviewed draft becomes the assessment. Throws to the review on failure. */
  async function publishReviewed() {
    if (editing) {
      await recruiterAPI.applyDraft(reviewDraft.id);
      navigate(`/recruiter/assessments/${editId}?updated=1`);
      return;
    }
    let data;
    try {
      data = await recruiterAPI.publishDraft(
        reviewDraft.id,
        nextRound ? { previousRoundId: nextRound.id } : undefined,
      );
    } catch (err) {
      // A plan limit reached between generating and publishing has a fix the
      // recruiter can act on; show it on the form with its link.
      if (licenceFix(err.response?.data)) {
        setReviewDraft(null);
        setError(err.response.data.error);
        setUpgradeUrl(licenceFix(err.response.data));
        return;
      }
      throw err;
    }

    // Invitations go out only now, because until this line there was nothing
    // to invite anyone to. A failure here is reported on the assessment page
    // rather than thrown: the assessment exists and is not lost, and the
    // recruiter can retry the upload there against a saved list.
    let invited = 0;
    let inviteFailed = null;

    if (nextRound?.candidates.length) {
      try {
        const result = await recruiterAPI.advanceRound(
          nextRound.id,
          nextRound.candidates.map(c => c.sessionId),
          data.id,
        );
        invited = result.queued || 0;
      } catch (err) {
        inviteFailed = err.response?.data?.error
          || 'The assessment was created, but the shortlisted candidates could not be invited.';
      }
    } else if (candidateRows.length) {
      // Just the two fields the API wants. The rows also carry the
      // spreadsheet line number, which exists so the preview can point at
      // a row and means nothing to the server.
      const people = candidateRows.map(r => ({ name: r.name, email: r.email }));
      if (has('bulk-invite')) {
        try {
          const result = await recruiterAPI.inviteBulk(data.id, people);
          invited = result.queued || 0;
        } catch (err) {
          inviteFailed = err.response?.data?.error
            || 'The assessment was created, but the invitations could not be sent.';
        }
      } else {
        // A plan without bulk invites can still add people one at a time,
        // so they are sent the same way: one at a time.
        for (const p of people) {
          try {
            await recruiterAPI.inviteCandidate(data.id, p.name, p.email);
            invited += 1;
          } catch (err) {
            inviteFailed = err.response?.data?.error
              || 'The assessment was created, but some invitations could not be sent.';
            break;
          }
        }
      }
    }

    // The job opening is told who went where, so its list shows them as
    // invited and they are not offered for a second invitation.
    if (opening && invited && !inviteFailed) {
      await openingAPI.markInvited(opening.id, data.id, candidateRows.map(r => r.email)).catch(() => {});
    }

    const params = new URLSearchParams({ created: '1' });
    if (invited) params.set('invited', String(invited));
    if (inviteFailed) params.set('inviteError', inviteFailed);
    if (nextRound) params.set('round', String(nextRound.number));
    navigate(`/recruiter/assessments/${data.id}?${params}`);
  }

  /** Leaving the review throws the draft away; the form keeps everything typed. */
  function closeReview() {
    if (reviewDraft) recruiterAPI.discardDraft(reviewDraft.id).catch(() => {});
    setReviewDraft(null);
  }

  const summary = [
    hasJd ? 'JD' : null,
    `${skills.length} skill${skills.length !== 1 ? 's' : ''}`,
    mcqTotal ? `${mcqTotal} question${mcqTotal !== 1 ? 's' : ''}` : null,
    codeTotal ? `${codeTotal} challenge${codeTotal !== 1 ? 's' : ''}` : null,
    caseTotal ? `${caseTotal} case stud${caseTotal !== 1 ? 'ies' : 'y'}` : null,
    writtenTotal ? `${writtenTotal} written` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (editing && !original) {
    return (
      <AppShell title="Edit assessment">
        {loadError ? (
          <EmptyState
            title="Assessment not found"
            description={loadError}
            action={<Link to="/recruiter" className="btn-primary">Back to assessments</Link>}
          />
        ) : (
          <LoadingScreen label="Loading assessment" />
        )}
      </AppShell>
    );
  }

  const needsReview = editing && changesQuestions(skills.filter(k => k.name.trim()));

  return (
    <AppShell
      title={editing ? 'Edit assessment' : 'Create assessment'}
      description={editing ? 'Change the details, the skills or the questions' : 'Pick the role, the skills and how long each question gets'}
    >
      <div className="mx-auto max-w-3xl">
        {editing
          ? <PageBack to={`/recruiter/assessments/${editId}`} label="Back to assessment" />
          : <PageBack to="/recruiter" label="All assessments" />}

        <ReadOnlyNotice action={editing ? 'Editing an assessment' : 'Creating an assessment'} className="mb-6" />

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Job description - first, because it fills in everything below it.
              Not offered when editing: it would refill the skills. */}
          {!editing && (
          <div className="card border-cobalt-200 ring-1 ring-cobalt-100">
            <div className="mb-1 flex items-center gap-2">
              <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-cobalt-600 text-xs font-bold text-white">
                1
              </span>
              <h2 className="font-semibold text-ink-900">
                Start with the job description{' '}
                <span className="text-sm font-normal text-ink-400">(optional)</span>
              </h2>
            </div>
            <p className="mb-3 text-xs text-ink-500">
              Upload the role's JD and the rest of this form fills itself in - the title, the seniority and the
              skills worth testing, each one still yours to change. The description is also used when the
              questions are generated, so it shapes the paper as well as the form. You can skip it entirely and
              fill everything in by hand.
            </p>

            {!hasJd ? (
              <>
                <label className="flex flex-col items-center justify-center gap-1 border-2 border-dashed border-ink-200 rounded-lg py-6 cursor-pointer text-ink-500 hover:border-cobalt-300 hover:text-cobalt-600 transition-colors text-sm font-medium">
                  <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={handleJdFile} disabled={jdParsing} />
                  {jdParsing ? 'Reading PDF…' : '↑ Upload job description PDF'}
                  {!jdParsing && <span className="text-xs font-normal text-ink-400">PDF, up to 10 MB</span>}
                </label>

                <button
                  type="button"
                  onClick={() => setJdPasteMode(v => !v)}
                  className="mt-2 text-xs font-medium text-cobalt-600 hover:underline"
                >
                  {jdPasteMode ? '← Upload a PDF instead' : "Can't upload a PDF? Paste the text instead →"}
                </button>

                {jdPasteMode && (
                  <div className="mt-3 space-y-2">
                    <textarea
                      value={jdPasteText}
                      onChange={e => setJdPasteText(e.target.value)}
                      rows={6}
                      placeholder="Paste the job description text here…"
                      className="input resize-none"
                    />
                    <button
                      type="button"
                      onClick={usePastedJd}
                      disabled={jdPasteText.trim().length < 30}
                      className="btn-secondary text-sm"
                    >
                      Use this text
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3 bg-ink-50 rounded-lg border border-ink-200 text-sm">
                  <span className="text-ink-700 truncate">
                    📄 {jdFileName}{/\.pdf$/i.test(jdFileName) && <span className="text-ink-400"> · PDF Analyse</span>}
                  </span>
                  <button type="button" onClick={clearJd} className="flex-shrink-0 text-ink-400 hover:text-fail-500 transition-colors text-lg" title="Remove PDF">×</button>
                </div>

                {/* What the description was read into.
                    Shown rather than applied silently: a recruiter signing off
                    on an assessment should be able to see which values came
                    from the document and which the model guessed. */}
                {drafting && (
                  <div className="flex items-center gap-2.5 rounded-lg border border-cobalt-100 bg-cobalt-50 px-3 py-2.5 text-sm text-cobalt-800">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cobalt-500 border-t-transparent" />
                    Reading the description and filling in the form…
                  </div>
                )}

                {!drafting && draftError && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                    <p className="font-medium">Filled in by hand from here</p>
                    <p className="mt-0.5">{draftError}</p>
                  </div>
                )}

                {!drafting && draft && (
                  <div className="rounded-lg border border-pass-200 bg-pass-50 px-3 py-3 text-sm">
                    <p className="font-medium text-pass-800">
                      Form filled in from the description
                      {draft.skills?.length
                        ? ` - ${draft.skills.length} skill${draft.skills.length === 1 ? '' : 's'} suggested`
                        : ''}
                    </p>
                    {draft.summary && <p className="mt-1 text-ink-600">{draft.summary}</p>}

                    {draft.skills?.length > 0 && (
                      <ul className="mt-2 space-y-0.5">
                        {draft.skills.map(s => (
                          <li key={s.name} className="text-xs text-ink-600">
                            <span className="font-medium text-ink-800">{s.name}</span>
                            {' - '}{s.questionCount} questions
                            {s.reason ? ` · ${s.reason}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}

                    {draft.inferred?.length > 0 && (
                      <p className="mt-2 text-xs text-amber-800">
                        Guessed rather than stated in the description:{' '}
                        <strong>{draft.inferred.join(', ')}</strong>. Worth a look before you generate.
                      </p>
                    )}

                    <p className="mt-2 text-xs text-ink-500">
                      Everything below is a starting point - change anything that does not match the role.
                    </p>

                    <button
                      type="button"
                      onClick={() => autofillFrom(jobDescription)}
                      className="mt-2 text-xs font-medium text-cobalt-600 hover:underline"
                    >
                      Read it again
                    </button>
                  </div>
                )}
              </div>
            )}
            {jdError && <p className="text-sm text-fail-600 mt-2">{jdError}</p>}
          </div>
          )}

          {/* Position - filled in from the description above when there is one. */}
          <div className="card">
            <div className="mb-4 flex items-center gap-2">
              {!editing && (
                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-ink-200 text-xs font-bold text-ink-700">
                  2
                </span>
              )}
              <h2 className="font-semibold text-ink-900">Position Details</h2>
              {draft && <span className="badge-blue">filled from the JD</span>}
            </div>
            <div className="space-y-4">
              <div>
                <label className="label">Job Title / Position *</label>
                <input
                  type="text"
                  value={position}
                  onChange={e => setPosition(e.target.value)}
                  placeholder="e.g., Frontend Developer, Data Analyst, DevOps Engineer"
                  className="input"
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">Years of Experience</label>
                  <select
                    value={yearsOfExperience}
                    onChange={e => setYearsOfExperience(Number(e.target.value))}
                    className="input"
                    disabled={paperLocked}
                  >
                    {Array.from({ length: MAX_YEARS + 1 }, (_, y) => (
                      <option key={y} value={y}>{yearLabel(y)}</option>
                    ))}
                  </select>
                  <p className="text-xs text-ink-500 mt-1">Calibrates how hard the AI makes questions.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Skills */}
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-ink-900">Skills to Assess</h2>
                {hasJd && (
                  <p className="text-xs text-ink-500 mt-0.5">
                    Suggested from the job description - change, remove or add any. The description also shapes these questions.
                  </p>
                )}
              </div>
              <span className="text-sm text-ink-500">{summary}</span>
            </div>
            {paperLocked && (
              <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                {started} candidate{started === 1 ? ' has' : 's have'} already started this assessment, so its skills and
                questions are locked - changing them now would mark people on different papers. The weightage can still
                change; every result is worked out again with it.
              </p>
            )}
            {skills.length > 0 && (
              <div className="space-y-3">
                {skills.map((k, i) => (
                  <SkillRow
                    key={i}
                    skill={k}
                    index={i}
                    onChange={updateSkill}
                    onWeight={updateWeight}
                    onRemove={removeSkill}
                    canRemove={skills.length > 1}
                    locked={paperLocked}
                  />
                ))}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm">
              {editing && namedSkills.length > 0 && namedSkills.every(k => k.weight === '' || k.weight === null || k.weight === undefined) ? (
                <span className="font-medium text-ink-500">No weightage - every question counts the same</span>
              ) : (
                <span className={weightTotal === 100 ? 'font-medium text-pass-700' : 'font-medium text-fail-600'}>
                  Total weightage: {weightTotal}%{weightTotal === 100 ? ' ✓' : ' - must be 100%'}
                </span>
              )}
              {weightsTouched && (
                <button type="button" onClick={() => setWeightsTouched(false)} className="text-xs font-medium text-cobalt-600 hover:underline">
                  Split equally
                </button>
              )}
            </div>
            {!paperLocked && (
            <button
              type="button"
              onClick={addSkill}
              className="mt-4 w-full border-2 border-dashed border-ink-200 text-ink-500 hover:border-cobalt-300 hover:text-cobalt-600 rounded-lg py-3 text-sm font-medium transition-colors"
            >
              + Add {skills.length > 0 ? 'Another ' : ''}Skill
            </button>
            )}
          </div>

          {/* Assessment settings */}
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Assessment Settings</h2>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">
                    Passing Score <span className="text-ink-400 font-normal">(optional)</span>
                  </label>
                  <div className="relative max-w-[8rem]">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={passingScore}
                      onChange={e => setPassingScore(e.target.value)}
                      placeholder="70"
                      className="input pr-8"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 text-sm">%</span>
                  </div>
                  <p className="text-xs text-ink-500 mt-1">Threshold shown on candidate results.</p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 p-3 bg-ink-50 rounded-lg border border-ink-200">
                <div>
                  <p className="text-sm font-medium text-ink-800">Camera Proctoring</p>
                  <p className="text-xs text-ink-500 mt-0.5">
                    When on, candidates must grant webcam access. Their head position is tracked and
                    flagged if they look away from the screen too much.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={cameraEnabled}
                  onClick={() => setCameraEnabled(v => !v)}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                    cameraEnabled ? 'bg-cobalt-600' : 'bg-ink-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      cameraEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 p-3 bg-ink-50 rounded-lg border border-ink-200">
                <div>
                  <p className="text-sm font-medium text-ink-800">Same questions for every candidate</p>
                  <p className="text-xs text-ink-500 mt-0.5">
                    Everyone sits the same paper, so scores are comparable and one answer key covers the
                    whole round. Turn this off to hand each candidate a different set of questions, which
                    makes answers harder to pass around but means no two results measure the same thing.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!varyQuestions}
                  aria-label="Same questions for every candidate"
                  onClick={() => setVaryQuestions(v => !v)}
                  disabled={paperLocked}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    !varyQuestions ? 'bg-cobalt-600' : 'bg-ink-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      !varyQuestions ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div>
                <label className="label">
                  Instructions for Candidates <span className="text-ink-400 font-normal">(optional)</span>
                </label>
                <textarea
                  value={instructions}
                  onChange={e => setInstructions(e.target.value)}
                  placeholder="e.g., Bring your certificate number to the interview."
                  rows={3}
                  className="input resize-none"
                />
                <p className="hint">
                  Shown to the candidate as "A note from the recruiter" on the start page. The rules
                  about timing, attempts and proctoring are described automatically - you don't need
                  to repeat them here.
                </p>
              </div>
            </div>
          </div>

          {/* Expiry */}
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-1">
              Link Expiry <span className="text-ink-400 font-normal text-sm">(optional)</span>
            </h2>
            <p className="text-xs text-ink-500 mb-3">Candidates will see an "expired" message after this date</p>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={e => setExpiresAt(e.target.value)}
              className="input max-w-xs"
              min={editing ? undefined : new Date().toISOString().slice(0, 16)}
            />
          </div>

          {/* Scheduled sitting.
              Distinct from expiry above: expiry is how long the invitation
              stays good for, this is the hour everybody sits it. */}
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-1">
              Scheduled Window <span className="text-ink-400 font-normal text-sm">(optional)</span>
            </h2>
            <p className="text-xs text-ink-500 mb-3">
              Run everybody at the same time - say 3pm to 4pm. The link will not open before the start,
              and at the end any attempt still running is submitted with whatever has been answered.
              Leave both blank and candidates take it whenever they like, as they do now.
            </p>

            {lacksWindow ? (
              <UpgradeNotice feature="timed-window">
                Your {planName || 'current'} plan can still use the link expiry above.
              </UpgradeNotice>
            ) : (
              <>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <div className="flex-1">
                    <label className="label" htmlFor="window-opens">Opens</label>
                    <input
                      id="window-opens"
                      type="datetime-local"
                      value={windowOpensAt}
                      onChange={e => setWindowOpensAt(e.target.value)}
                      className="input"
                      min={editing ? undefined : new Date().toISOString().slice(0, 16)}
                    />
                  </div>
                  <div className="flex-1">
                    <label className="label" htmlFor="window-closes">Closes</label>
                    <input
                      id="window-closes"
                      type="datetime-local"
                      value={windowClosesAt}
                      onChange={e => setWindowClosesAt(e.target.value)}
                      className="input"
                      min={windowOpensAt || (editing ? undefined : new Date().toISOString().slice(0, 16))}
                    />
                  </div>
                </div>

                {windowProblem && <p className="mt-2 text-sm text-red-600">{windowProblem}</p>}

                {(windowOpensAt || windowClosesAt) && (
                  <button
                    type="button"
                    onClick={() => { setWindowOpensAt(''); setWindowClosesAt(''); }}
                    className="mt-2 text-sm text-ink-500 hover:text-ink-800"
                  >
                    Clear the window
                  </button>
                )}
              </>
            )}
          </div>

          {/* AI model. Shown only when the server has at least one provider;
              with a single one there is nothing to choose, but naming it still
              tells the recruiter who is writing their questions. */}
          {aiProviders.length > 0 && !paperLocked && (
            <div className="card border-violet-100 ring-1 ring-violet-50">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-ink-900 mb-1">AI model for the questions</h2>
                  <p className="text-xs text-ink-500">
                    {editing
                      ? 'Skills you add or change are written by this model; the rest keep their questions. You review everything before it is saved.'
                      : 'The questions are written by the model you pick. You review every one before the assessment is created, and can regenerate any of them - with this model or another.'}
                  </p>
                  {editing && (
                    <label className="mt-3 flex items-center gap-2 text-sm text-ink-800">
                      <input
                        type="checkbox"
                        checked={regenerateAll}
                        onChange={e => setRegenerateAll(e.target.checked)}
                        className="h-4 w-4 rounded border-ink-300 text-violet-600"
                      />
                      Write every question again with this model
                    </label>
                  )}
                </div>
                <select
                  value={aiProvider}
                  onChange={e => setAiProvider(e.target.value)}
                  disabled={loading || aiProviders.length < 2}
                  aria-label="AI model"
                  className="input max-w-xs disabled:opacity-70"
                >
                  {aiProviders.map(p => (
                    <option key={p.id} value={p.id}>{p.label}{p.model ? ` · ${p.model}` : ''}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Over the whole page, not inside the form: the recruiter is usually
              looking at the skills, far above where a card in the form would be,
              and would see nothing happen after pressing Generate. Portalled to
              <body> so no styled ancestor can shrink what "fixed" covers. */}
          {loading && createPortal(
            <div
              role="status"
              aria-live="polite"
              className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm animate-fade-in"
            >
              <div className="w-full max-w-md rounded-2xl bg-white px-6 py-10 text-center shadow-lg">
                <div className="animate-spin w-12 h-12 border-4 border-cobalt-600 border-t-transparent rounded-full mx-auto mb-5" />
                <p className="font-display text-lg font-semibold text-ink-900">
                  {busyText?.title || `Generating questions with ${aiProviders.find(p => p.id === aiProvider)?.label || 'AI'}…`}
                </p>
                <p className="text-sm text-ink-500 mt-2">
                  {busyText?.detail || (
                    <>
                      Creating {summary.replace(/^JD · /, '')}
                      {hasJd ? ', shaped by the job description' : ''}. You will review them next.
                    </>
                  )}
                </p>
              </div>
            </div>,
            document.body,
          )}

          {/* Candidates.
              Last, because it is the only part that acts on the outside world:
              everything above describes the assessment, this decides who is
              emailed the moment it exists. */}
          {editing ? null : nextRound?.candidates.length ? (
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-1">
              Round {nextRound.number} candidates
            </h2>
            <p className="text-xs text-ink-500 mb-3">
              Shortlisted from <strong>{nextRound.position}</strong>.{' '}
              {nextRound.candidates.length === 1
                ? 'This candidate is'
                : `These ${nextRound.candidates.length} candidates are`} emailed a link as soon as this assessment is created.
            </p>
            <ul className="max-h-60 space-y-1 overflow-y-auto">
              {nextRound.candidates.map(c => (
                <li key={c.sessionId} className="flex items-center justify-between gap-3 rounded-lg border border-ink-100 px-3 py-2">
                  <span className="truncate text-sm font-medium text-ink-800">{c.name}</span>
                  <span className="truncate text-xs text-ink-400">{c.email}</span>
                </li>
              ))}
            </ul>
          </div>
          ) : (
          <div className="card">
            {nextRoundError && <p className="mb-2 text-sm text-amber-700">{nextRoundError}</p>}
            {openingError && <p className="mb-2 text-sm text-amber-700">{openingError}</p>}
            {opening && (
              <p className="mb-3 rounded-lg bg-cobalt-50 px-3 py-2 text-sm text-cobalt-800">
                {opening.invitedFrom} shortlisted applicant{opening.invitedFrom === 1 ? '' : 's'} from{' '}
                <Link to={`/recruiter/jobs/${opening.id}`} className="font-medium underline">{opening.title}</Link>{' '}
                {opening.invitedFrom === 1 ? 'is' : 'are'} on the list below. Remove anyone you do not want to invite.
              </p>
            )}
            <h2 className="font-semibold text-ink-900 mb-1">
              Invite Candidates <span className="text-ink-400 font-normal text-sm">(optional)</span>
            </h2>
            <p className="text-xs text-ink-500 mb-3">
              Everyone you add here is emailed a link as soon as the assessment is created.
              Skip this and you can invite people later on the assessment page.
            </p>

            <InvitePanel
              mode="collect"
              value={candidateRows}
              onChange={setCandidateRows}
              disabled={readOnly || loading}
            />
          </div>
          )}

          {/* Sticky action bar - the primary action stays reachable on this long form. */}
          <div className="sticky bottom-0 -mx-4 border-t border-ink-100 bg-paper/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {error && (
              <p className="mb-2 text-sm font-medium text-fail-600">
                {error}
                {upgradeUrl && (
                  <>
                    {' '}
                    <a href={upgradeUrl} className="underline font-semibold">Contact us →</a>
                  </>
                )}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-ink-500">{summary}</span>
              <div className="flex flex-wrap gap-3">
                <Link to={editing ? `/recruiter/assessments/${editId}` : '/recruiter'} className="btn-secondary">Cancel</Link>
                {editing && !paperLocked && !needsReview && (
                  <button
                    type="button"
                    onClick={e => handleSubmit(e, { review: true })}
                    disabled={loading || saving || readOnly}
                    className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Review questions
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading || saving || readOnly}
                  title={readOnly ? 'Changes are paused while this account is read-only' : undefined}
                  className="btn-primary px-8 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {editing
                    ? saving ? 'Saving…' : needsReview ? 'Review & save' : 'Save changes'
                    : loading ? 'Generating…' : 'Generate & review'}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {reviewDraft && (
        <QuestionReview
          draft={reviewDraft}
          providers={aiProviders}
          onDraftChange={setReviewDraft}
          onPublish={publishReviewed}
          onBack={closeReview}
          mode={editing ? 'edit' : 'create'}
        />
      )}
    </AppShell>
  );
}
