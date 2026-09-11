import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { recruiterAPI } from '../api.js';
import { useAccountStatus } from '../lib/accountStatus.js';
import { usePlanFeatures } from '../lib/planFeatures.js';
import { ReadOnlyNotice } from '../components/AccountStatusBanner.jsx';
import AppShell, { PageBack } from '../components/AppShell.jsx';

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

const MAX_YEARS = 40;

function newMcqSkill() {
  return { type: 'mcq', name: '', focusArea: '', timePerQuestion: 60, count: 10, difficulty: { easy: 3, medium: 4, hard: 3 } };
}
function newCodeSkill() {
  return { type: 'code', name: '', timeLimit: 2700, challengeCount: 3 };
}

const diffSum = d => (Number(d?.easy) || 0) + (Number(d?.medium) || 0) + (Number(d?.hard) || 0);

// Split a total into easy/medium/hard ~30/40/30 so it always sums exactly.
function balanced(count) {
  const c = Math.max(0, Number(count) || 0);
  const easy = Math.round(c * 0.3);
  const hard = Math.round(c * 0.3);
  return { easy, medium: Math.max(0, c - easy - hard), hard };
}

const JD_MAX_CHARS = 12000;

// Extract text from a PDF in the browser. pdfjs is loaded lazily so it only
// weighs on the bundle when a recruiter actually uploads a job description.
async function extractPdfText(file) {
  const pdfjsLib = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  let out = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    out += content.items.map(it => (typeof it.str === 'string' ? it.str : '')).join(' ') + '\n';
  }
  return out;
}

function yearLabel(y) {
  if (y === 0) return 'Fresher (< 1 year)';
  return `${y} year${y === 1 ? '' : 's'}`;
}

// One skill = one topic sent to the backend. For MCQ skills the recruiter sets a
// question count, then how many of those are easy / medium / hard — the three
// must add up to the count (validated live below). Code skills draw from the
// curated challenge bank instead.
function SkillRow({ skill, index, onChange, onRemove, canRemove }) {
  const isCode = skill.type === 'code';
  const sum = diffSum(skill.difficulty);
  const count = Number(skill.count) || 0;
  const matches = sum === count;
  const remaining = count - sum;

  function setType(type) {
    // Swap to a fresh skill of the chosen type, keeping whatever name was typed.
    const base = type === 'code' ? newCodeSkill() : newMcqSkill();
    onChange(index, { ...base, name: skill.name });
  }
  const setField = (field, value) => onChange(index, { ...skill, [field]: value });
  const setDiff = (level, value) =>
    onChange(index, { ...skill, difficulty: { ...skill.difficulty, [level]: Math.max(0, Number(value) || 0) } });

  // Split the count roughly 30% easy / 40% medium / 30% hard so it always sums exactly.
  function balancedDifficulty(count) {
    const c = Math.max(0, Number(count) || 0);
    const easy = Math.round(c * 0.3);
    const hard = Math.round(c * 0.3);
    const medium = Math.max(0, c - easy - hard);
    return { easy, medium, hard };
  }
  // Entering or changing the question count auto-distributes it across the three
  // difficulty levels. The recruiter can still fine-tune each level afterwards.
  function setCount(value) {
    const count = Math.max(0, Number(value) || 0);
    onChange(index, { ...skill, count, difficulty: balancedDifficulty(count) });
  }

  return (
    <div className="flex items-start gap-3 p-4 bg-ink-50 rounded-lg border border-ink-200">
      <div className="flex-shrink-0 w-6 h-6 bg-cobalt-600 text-white rounded-full flex items-center justify-center text-xs font-bold mt-2">
        {index + 1}
      </div>
      <div className="flex-1 space-y-3">
        {/* Type toggle */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setType('mcq')}
            className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
              !isCode ? 'bg-cobalt-600 text-white border-cobalt-600' : 'bg-white text-ink-600 border-ink-200 hover:border-cobalt-200'
            }`}
          >
            MCQ
          </button>
          <button
            type="button"
            onClick={() => setType('code')}
            className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
              isCode ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-ink-600 border-ink-200 hover:border-violet-200'
            }`}
          >
            Code Challenge
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Skill</label>
            <input
              type="text"
              value={skill.name}
              onChange={e => setField('name', e.target.value)}
              placeholder="e.g., JavaScript, React, SQL"
              className="input"
            />
          </div>
          {isCode ? (
            <div>
              <label className="label">Time Limit</label>
              <select
                value={skill.timeLimit || 2700}
                onChange={e => setField('timeLimit', Number(e.target.value))}
                className="input"
              >
                {CODE_TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          ) : (
            <div>
              <label className="label">Time per Question</label>
              <select
                value={skill.timePerQuestion}
                onChange={e => setField('timePerQuestion', Number(e.target.value))}
                className="input"
              >
                {TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}
        </div>

        {isCode ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="label">Number of Challenges</label>
              <input
                type="number"
                min="1"
                max="10"
                value={skill.challengeCount}
                onChange={e => setField('challengeCount', Math.max(1, Number(e.target.value) || 1))}
                className="input"
              />
            </div>
            <p className="text-xs text-violet-600 bg-violet-50 px-3 py-2 rounded-lg border border-violet-100">
              Coding challenges are auto-selected from our curated bank for this skill.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Number of Questions</label>
                <input
                  type="number"
                  min="1"
                  max="60"
                  value={skill.count}
                  onChange={e => setCount(e.target.value)}
                  className="input"
                />
              </div>
            </div>

            <div>
              <label className="label">
                Focus Area <span className="text-ink-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={skill.focusArea || ''}
                onChange={e => setField('focusArea', e.target.value)}
                placeholder="e.g., async/await & decorators — or describe what to emphasise"
                className="input"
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
                      type="number"
                      min="0"
                      max="60"
                      value={skill.difficulty[level]}
                      onChange={e => setDiff(level, e.target.value)}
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
                    ? `${sum} of ${count} assigned — ${remaining} left to distribute`
                    : `${sum} assigned — ${-remaining} over the ${count} you set`}
              </p>
            </div>
          </>
        )}
      </div>
      {canRemove && (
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

export default function CreateAssessment() {
  const navigate = useNavigate();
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
  // A plan limit is not the same kind of failure as a validation slip — it has
  // a fix the recruiter can act on, so the message carries a link to it.
  const [upgradeUrl, setUpgradeUrl] = useState(null);

  const { lacks, planName } = usePlanFeatures();
  const lacksWindow = lacks('timed-window');

  // Checked here as well as on the server so the recruiter finds out before
  // waiting a minute for question generation only to be told the end is before
  // the start.
  const windowProblem = (() => {
    if (lacksWindow) return '';
    if (!windowOpensAt && !windowClosesAt) return '';
    if (!windowOpensAt || !windowClosesAt) return 'Set both a start and an end, or leave both blank.';
    if (new Date(windowClosesAt) <= new Date(windowOpensAt)) return 'The window must end after it starts.';
    if (new Date(windowClosesAt) <= new Date()) return 'That window has already closed. Pick a time in the future.';
    return '';
  })();

  // Job description (optional). When a PDF is uploaded, the AI generates a block
  // of role-based questions from it, and also uses it to steer the skill questions.
  const [jobDescription, setJobDescription] = useState('');
  const [jdFileName, setJdFileName] = useState('');
  const [jdParsing, setJdParsing] = useState(false);
  const [jdError, setJdError] = useState('');
  const [jdBlock, setJdBlock] = useState({ count: 10, timePerQuestion: 60, difficulty: { easy: 3, medium: 4, hard: 3 } });
  const [jdPasteMode, setJdPasteMode] = useState(false);
  const [jdPasteText, setJdPasteText] = useState('');
  // Creating an assessment is the one thing this whole screen does, so a
  // deactivated account gets told that up front rather than after filling the
  // form in. The API refuses the POST either way.
  const { readOnly } = useAccountStatus();

  const hasJd = !!jobDescription;
  const jdCount = hasJd ? (Number(jdBlock.count) || 0) : 0;
  const jdSum = diffSum(jdBlock.difficulty);
  const jdMatches = jdSum === jdCount;

  const mcqTotal =
    jdCount + skills.reduce((s, k) => (k.type === 'code' ? s : s + (Number(k.count) || 0)), 0);
  const codeTotal = skills.reduce((s, k) => (k.type === 'code' ? s + (Number(k.challengeCount) || 0) : s), 0);

  const updateSkill = (idx, next) => setSkills(prev => prev.map((k, i) => (i === idx ? next : k)));
  const addSkill = () => setSkills(prev => [...prev, newMcqSkill()]);
  const removeSkill = idx => setSkills(prev => prev.filter((_, i) => i !== idx));

  async function handleJdFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // let the same file be re-selected after removal
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      return setJdError('Please upload a PDF file.');
    }
    if (file.size > 10 * 1024 * 1024) return setJdError('That PDF is over 10 MB — please upload a smaller one.');
    setJdError('');
    setJdParsing(true);
    try {
      const raw = await extractPdfText(file);
      const clean = raw.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (clean.length < 30) {
        setJdError('Could not read text from this PDF. If it is a scan or image, please upload a text-based PDF.');
      } else {
        setJobDescription(clean.slice(0, JD_MAX_CHARS));
        setJdFileName(file.name);
        // A JD is a valid source on its own — drop any untouched blank skill row
        // so the recruiter isn't forced to name a skill they don't need.
        setSkills(prev => prev.filter(k => k.name.trim()));
      }
    } catch (err) {
      // Surfaced only in the console — the recruiter sees the message below —
      // but without this, a real failure (worker load, corrupt file) was
      // indistinguishable from "this PDF has no text layer".
      console.error('[JD PDF] extraction failed:', err);
      setJdError('Failed to read that PDF. Please try another file.');
    } finally {
      setJdParsing(false);
    }
  }

  // Fallback for PDFs with no extractable text layer (scans, or text converted
  // to outlines by some design tools) — lets the recruiter paste the JD
  // instead of being blocked entirely.
  function usePastedJd() {
    const clean = jdPasteText.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (clean.length < 30) return;
    setJobDescription(clean.slice(0, JD_MAX_CHARS));
    setJdFileName('Pasted text');
    setJdPasteMode(false);
    setJdPasteText('');
    setJdError('');
    setSkills(prev => prev.filter(k => k.name.trim()));
  }

  function clearJd() {
    setJobDescription('');
    setJdFileName('');
    setJdError('');
    setJdPasteMode(false);
    setJdPasteText('');
    // Without a JD you need at least one skill — put a blank row back if empty.
    setSkills(prev => (prev.length === 0 ? [newMcqSkill()] : prev));
  }
  function setJdCount(v) {
    const count = Math.max(0, Number(v) || 0);
    setJdBlock(b => ({ ...b, count, difficulty: balanced(count) }));
  }
  function setJdDiff(level, v) {
    setJdBlock(b => ({ ...b, difficulty: { ...b.difficulty, [level]: Math.max(0, Number(v) || 0) } }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setUpgradeUrl(null);

    if (readOnly) {
      return setError(
        'This account is deactivated, so new assessments cannot be created. '
        + 'Settle the outstanding invoice from Billing, then ask us to reactivate it.'
      );
    }

    if (!position.trim()) return setError('Please enter a position title');
    if (windowProblem) return setError(windowProblem);

    // Blank skill rows are "not added" — a JD on its own is a valid source.
    const filledSkills = skills.filter(k => k.name.trim());

    if (!hasJd && filledSkills.length === 0) {
      return setError('Add at least one skill, or upload a job description.');
    }

    // Validate the job-description question block.
    if (hasJd) {
      if (jdCount < 1) return setError('Set at least 1 question for the job description, or remove the PDF.');
      if (jdSum !== jdCount) {
        return setError(`Job description: easy + medium + hard (${jdSum}) must equal the question count (${jdCount}).`);
      }
    }

    // Each named MCQ skill's easy + medium + hard must equal its question count.
    for (const k of filledSkills) {
      const who = k.name.trim();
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

    setLoading(true);
    try {
      const topics = [];
      if (hasJd) {
        topics.push({
          // Shown to the recruiter in results — use the job title, not a generic label.
          name: position.trim(),
          type: 'mcq',
          fromJobDescription: true,
          timePerQuestion: jdBlock.timePerQuestion,
          difficulty: { ...jdBlock.difficulty },
        });
      }
      topics.push(
        ...filledSkills.map(k =>
          k.type === 'code'
            ? { name: k.name.trim(), type: 'code', timeLimit: k.timeLimit, challengeCount: k.challengeCount }
            : {
                name: k.name.trim(),
                type: 'mcq',
                timePerQuestion: k.timePerQuestion,
                focusArea: k.focusArea?.trim() || undefined,
                difficulty: { ...k.difficulty },
              }
        )
      );
      const data = await recruiterAPI.createAssessment({
        position: position.trim(),
        yearsOfExperience: Number(yearsOfExperience),
        instructions: instructions.trim() || undefined,
        passingScore: passingScore === '' ? undefined : Number(passingScore),
        jobDescription: jobDescription || undefined,
        cameraEnabled,
        topics,
        expiresAt: expiresAt || null,
        varyQuestions,
        // datetime-local gives a local wall-clock string with no zone. Sending
        // it as-is would have the server read 15:00 as 15:00 UTC — the drive
        // would open at the wrong hour for everyone. Converting here turns it
        // into the instant the recruiter actually picked.
        window: windowOpensAt && windowClosesAt
          ? {
              opensAt: new Date(windowOpensAt).toISOString(),
              closesAt: new Date(windowClosesAt).toISOString(),
            }
          : null,
      });
      navigate(`/recruiter/assessments/${data.id}?created=1`);
    } catch (err) {
      const data = err.response?.data;
      setError(data?.error || 'Failed to create assessment. Check your API key.');
      setUpgradeUrl(data?.upgradeUrl || null);
      setLoading(false);
    }
  }

  const summary = [
    hasJd ? 'JD' : null,
    `${skills.length} skill${skills.length !== 1 ? 's' : ''}`,
    `${mcqTotal} question${mcqTotal !== 1 ? 's' : ''}`,
    codeTotal ? `${codeTotal} challenge${codeTotal !== 1 ? 's' : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <AppShell
      title="Create assessment"
      description="Pick the role, the skills and how long each question gets"
    >
      <div className="mx-auto max-w-3xl">
        <PageBack to="/recruiter" label="All assessments" />

        <ReadOnlyNotice action="Creating an assessment" className="mb-6" />

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Position */}
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-4">Position Details</h2>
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

          {/* Job description */}
          <div className="card">
            <h2 className="font-semibold text-ink-900 mb-1">
              Job Description <span className="text-ink-400 font-normal text-sm">(optional)</span>
            </h2>
            <p className="text-xs text-ink-500 mb-3">
              Upload the role's JD (PDF). The AI reads it, generates a set of role-based questions, and tailors your
              skill questions to the role. You can use a JD on its own, skills on their own, or both together.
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
                    📄 {jdFileName} <span className="text-ink-400">· {jobDescription.length.toLocaleString()} chars read</span>
                  </span>
                  <button type="button" onClick={clearJd} className="flex-shrink-0 text-ink-400 hover:text-fail-500 transition-colors text-lg" title="Remove PDF">×</button>
                </div>

                <div className="p-4 bg-ink-50 rounded-lg border border-ink-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="label">Questions from the job description</label>
                      <input type="number" min="1" max="60" value={jdBlock.count} onChange={e => setJdCount(e.target.value)} className="input" />
                    </div>
                    <div>
                      <label className="label">Time per Question</label>
                      <select
                        value={jdBlock.timePerQuestion}
                        onChange={e => setJdBlock(b => ({ ...b, timePerQuestion: Number(e.target.value) }))}
                        className="input"
                      >
                        {TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="label">Difficulty breakdown</label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {['easy', 'medium', 'hard'].map(level => (
                        <div key={level}>
                          <span className="block text-[11px] text-ink-500 capitalize mb-1">{level}</span>
                          <input
                            type="number"
                            min="0"
                            max="60"
                            value={jdBlock.difficulty[level]}
                            onChange={e => setJdDiff(level, e.target.value)}
                            className="input py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                    <p className={`text-xs mt-1.5 ${jdMatches ? 'text-pass-600' : jdCount - jdSum > 0 ? 'text-warn-600' : 'text-fail-600'}`}>
                      {jdMatches
                        ? `✓ ${jdSum} of ${jdCount} question${jdCount !== 1 ? 's' : ''} assigned`
                        : jdCount - jdSum > 0
                          ? `${jdSum} of ${jdCount} assigned — ${jdCount - jdSum} left to distribute`
                          : `${jdSum} assigned — ${jdSum - jdCount} over the ${jdCount} you set`}
                    </p>
                  </div>
                </div>
              </div>
            )}
            {jdError && <p className="text-sm text-fail-600 mt-2">{jdError}</p>}
          </div>

          {/* Skills */}
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-ink-900">Skills to Assess</h2>
                {hasJd && <p className="text-xs text-ink-500 mt-0.5">Optional — you already have a job description.</p>}
              </div>
              <span className="text-sm text-ink-500">{summary}</span>
            </div>
            {skills.length > 0 && (
              <div className="space-y-3">
                {skills.map((k, i) => (
                  <SkillRow
                    key={i}
                    skill={k}
                    index={i}
                    onChange={updateSkill}
                    onRemove={removeSkill}
                    canRemove={skills.length > 1 || hasJd}
                  />
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={addSkill}
              className="mt-4 w-full border-2 border-dashed border-ink-200 text-ink-500 hover:border-cobalt-300 hover:text-cobalt-600 rounded-lg py-3 text-sm font-medium transition-colors"
            >
              + Add {skills.length > 0 ? 'Another ' : ''}Skill
            </button>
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
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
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
                  about timing, attempts and proctoring are described automatically — you don't need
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
              min={new Date().toISOString().slice(0, 16)}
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
              Run everybody at the same time — say 3pm to 4pm. The link will not open before the start,
              and at the end any attempt still running is submitted with whatever has been answered.
              Leave both blank and candidates take it whenever they like, as they do now.
            </p>

            {lacksWindow ? (
              <div className="alert-info">
                <div>
                  <p className="font-medium">Scheduling is on Growth and Enterprise</p>
                  <p className="mt-0.5 text-sm opacity-90">
                    Your {planName || 'current'} plan can still use the link expiry above.
                  </p>
                  <Link to="/pricing" className="btn-secondary btn-sm mt-3 inline-flex">See plans</Link>
                </div>
              </div>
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
                      min={new Date().toISOString().slice(0, 16)}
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
                      min={windowOpensAt || new Date().toISOString().slice(0, 16)}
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

          {loading && (
            <div className="card text-center py-8">
              <div className="animate-spin w-10 h-10 border-4 border-cobalt-600 border-t-transparent rounded-full mx-auto mb-4" />
              <p className="font-medium text-ink-700">Generating questions with AI…</p>
              <p className="text-sm text-ink-500 mt-1">
                Creating {mcqTotal} question{mcqTotal !== 1 ? 's' : ''}
                {hasJd ? ' (including from the job description)' : ''}. This may take a moment.
              </p>
            </div>
          )}

          {/* Sticky action bar — the primary action stays reachable on this long form. */}
          <div className="sticky bottom-0 -mx-4 border-t border-ink-100 bg-paper/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {error && (
              <p className="mb-2 text-sm font-medium text-fail-600">
                {error}
                {upgradeUrl && (
                  <>
                    {' '}
                    <Link to={upgradeUrl} className="underline font-semibold">View plans →</Link>
                  </>
                )}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-ink-500">{summary}</span>
              <div className="flex gap-3">
                <Link to="/recruiter" className="btn-secondary">Cancel</Link>
                <button
                  type="submit"
                  disabled={loading || readOnly}
                  title={readOnly ? 'Creating assessments is paused while this account is deactivated' : undefined}
                  className="btn-primary px-8 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading
                    ? 'Generating…'
                    : `Generate assessment (${mcqTotal} question${mcqTotal !== 1 ? 's' : ''}${
                        codeTotal ? ` + ${codeTotal} challenge${codeTotal !== 1 ? 's' : ''}` : ''
                      })`}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
