import { useEffect, useMemo, useState } from 'react';
import { recruiterAPI } from '../../api.js';
import { Badge, Button, Spinner, SparkIcon, CheckIcon, CodeIcon, AlertIcon, XIcon, PencilIcon } from '../ui/index.jsx';

/**
 * The review step between generating and publishing an assessment.
 *
 * Every question is shown with its answer before anything is saved. The
 * recruiter can regenerate the whole paper, one skill, or a single question,
 * with the same AI or a different one, and only "Publish" turns the draft into
 * an assessment (and spends a quota slot).
 */

const DIFF_TONE = { easy: 'green', medium: 'yellow', hard: 'red' };
const letter = (i) => String.fromCharCode(65 + i);

/** Renders ``` fenced snippets as code blocks; everything else as text. */
function RichText({ text, className = '' }) {
  const parts = String(text || '').split(/```[a-zA-Z0-9]*\n?/);
  return (
    <div className={className}>
      {parts.map((part, i) => {
        if (!part.trim()) return null;
        return i % 2 === 1 ? (
          <pre key={i} className="my-2 overflow-x-auto rounded-lg bg-ink-900 p-3 font-mono text-xs leading-relaxed text-ink-50">
            {part.replace(/\n$/, '')}
          </pre>
        ) : (
          <p key={i} className="whitespace-pre-wrap break-words">{part.trim()}</p>
        );
      })}
    </div>
  );
}

// One-click instructions for the skill-level box, by what the skill holds.
const QUICK_ASKS = {
  mcq: ['Make them tougher', 'Make them easier', 'More code-based questions', 'More real-world scenarios', 'Shorter, clearer wording'],
  case: ['Make them tougher', 'Make them easier', 'More numbers and data', 'More real-world scenarios', 'Shorter, clearer wording'],
  written: ['Make them tougher', 'Make them easier', 'More situational questions', 'More real-world scenarios', 'Shorter, clearer wording'],
  all: ['Make them tougher', 'Make them easier', 'More real-world scenarios', 'Shorter, clearer wording'],
};
const QUICK_ASKS_ONE = ['Make it tougher', 'Make it easier', 'Turn it into a code question', 'Clearer wording'];

// Skills the AI wrote, and so can rewrite. Coding challenges come from the
// curated bank with tested cases.
const REFINABLE = new Set(['mcq', 'case', 'written']);
const typeOf = (t) => t?.type || 'mcq';

const EDIT_BUTTON = 'inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50';
const lines = (text) => String(text || '').split('\n').map(s => s.trim()).filter(Boolean);

/** Save and Cancel, plus whatever the server said was wrong. */
function EditorActions({ problem, saving, onCancel }) {
  return (
    <>
      {problem && (
        <p className="flex items-start gap-2 text-sm font-medium text-fail-600">
          <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" /> {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" size="sm" loading={saving}>Save</Button>
      </div>
    </>
  );
}

/** The recruiter's own wording for a multiple-choice question. */
function McqEditor({ q, saving, onSave, onCancel }) {
  const [question, setQuestion] = useState(q.question);
  const [options, setOptions] = useState(q.options);
  const [correct, setCorrect] = useState(q.correct);
  const [explanation, setExplanation] = useState(q.explanation || '');
  const [problem, setProblem] = useState('');

  async function save(e) {
    e.preventDefault();
    setProblem('');
    const err = await onSave({ question, options, correct, explanation });
    if (err) setProblem(err);
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <label className="block">
        <span className="label">Question</span>
        <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={3} maxLength={2000} className="input text-sm" disabled={saving} />
      </label>
      <fieldset>
        <legend className="label">Options <span className="font-normal text-ink-400">- tick the correct one</span></legend>
        <div className="grid gap-2">
          {options.map((opt, i) => (
            <div key={i} className={`flex items-center gap-2 rounded-lg border p-2 ${correct === i ? 'border-pass-500 bg-pass-50' : 'border-ink-100'}`}>
              <input
                type="radio"
                name={`correct-${q.id}`}
                checked={correct === i}
                onChange={() => setCorrect(i)}
                disabled={saving}
                aria-label={`Option ${letter(i)} is the correct answer`}
                className="h-4 w-4 accent-green-600"
              />
              <span className="w-4 font-mono text-xs font-semibold text-ink-500">{letter(i)}</span>
              <input
                value={opt}
                onChange={e => setOptions(prev => prev.map((o, j) => (j === i ? e.target.value : o)))}
                maxLength={500}
                disabled={saving}
                aria-label={`Option ${letter(i)}`}
                className="input flex-1 bg-white text-sm"
              />
            </div>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="label">Explanation <span className="font-normal text-ink-400">(optional)</span></span>
        <textarea value={explanation} onChange={e => setExplanation(e.target.value)} rows={2} maxLength={2000} className="input text-sm" disabled={saving} />
      </label>
      <EditorActions problem={problem} saving={saving} onCancel={onCancel} />
    </form>
  );
}

/** The recruiter's own wording for an essay question or a case study. */
function OpenEditor({ item, isCase, saving, onSave, onCancel }) {
  const [title, setTitle] = useState(item.title || '');
  const [text, setText] = useState(isCase ? item.scenario || '' : item.question || '');
  const [tasks, setTasks] = useState((item.tasks || []).join('\n'));
  const [ideal, setIdeal] = useState(isCase ? item.idealApproach || '' : item.idealAnswer || '');
  const [points, setPoints] = useState((item.keyPoints || []).join('\n'));
  const [problem, setProblem] = useState('');

  async function save(e) {
    e.preventDefault();
    setProblem('');
    const err = await onSave(isCase
      ? { title, scenario: text, tasks: lines(tasks), idealApproach: ideal }
      : { question: text, idealAnswer: ideal, keyPoints: lines(points) });
    if (err) setProblem(err);
  }

  return (
    <form onSubmit={save} className="space-y-3">
      {isCase && (
        <label className="block">
          <span className="label">Title</span>
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} className="input text-sm" disabled={saving} />
        </label>
      )}
      <label className="block">
        <span className="label">{isCase ? 'Scenario' : 'Question'}</span>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={isCase ? 7 : 3} maxLength={isCase ? 5000 : 1500} className="input text-sm" disabled={saving} />
      </label>
      {isCase && (
        <label className="block">
          <span className="label">Tasks <span className="font-normal text-ink-400">- one per line</span></span>
          <textarea value={tasks} onChange={e => setTasks(e.target.value)} rows={4} className="input text-sm" disabled={saving} />
        </label>
      )}
      <label className="block">
        <span className="label">Strong answer <span className="font-normal text-ink-400">- the AI marks against this</span></span>
        <textarea value={ideal} onChange={e => setIdeal(e.target.value)} rows={3} maxLength={isCase ? 3000 : 2500} className="input text-sm" disabled={saving} />
      </label>
      {!isCase && (
        <label className="block">
          <span className="label">Key points <span className="font-normal text-ink-400">- one per line</span></span>
          <textarea value={points} onChange={e => setPoints(e.target.value)} rows={3} className="input text-sm" disabled={saving} />
        </label>
      )}
      <EditorActions problem={problem} saving={saving} onCancel={onCancel} />
    </form>
  );
}

function QuestionItem({ q, index, busy, busyLabel, disabled, updated, providerName, onRegenerate, onRefine, onEdit, saving }) {
  const [showWhy, setShowWhy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState('');
  const [editing, setEditing] = useState(false);

  async function saveEdit(data) {
    const err = await onEdit(data);
    if (!err) setEditing(false);
    return err;
  }

  async function submitAsk(text) {
    const instruction = (text ?? ask).trim();
    if (instruction.length < 3) return;
    const done = await onRefine(instruction);
    if (done) { setAsking(false); setAsk(''); }
  }

  return (
    <article
      className={`relative rounded-xl border bg-white p-4 shadow-xs transition sm:p-5 ${
        busy ? 'border-violet-300 ring-2 ring-violet-200' : updated ? 'border-pass-500 ring-1 ring-pass-100' : 'border-ink-200'
      }`}
    >
      {busy && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/75 backdrop-blur-[1px]">
          <div className="flex items-center gap-2 rounded-full bg-violet-50 px-4 py-2 text-sm font-medium text-violet-700 shadow-sm">
            <Spinner size="xs" tone="cobalt" /> {busyLabel}
          </div>
        </div>
      )}

      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className="flex h-7 min-w-[1.75rem] items-center justify-center rounded-full bg-ink-900 px-2 font-mono text-xs font-semibold text-white">
          {index + 1}
        </span>
        {q.difficulty && <Badge tone={DIFF_TONE[q.difficulty] || 'neutral'}>{q.difficulty}</Badge>}
        {updated && <Badge tone="green">Updated</Badge>}
        <div className="ml-auto flex gap-1.5">
          <button
            type="button"
            onClick={() => { setEditing(true); setAsking(false); }}
            disabled={disabled || editing}
            className={EDIT_BUTTON}
            title="Change the question, options or answer yourself"
          >
            <PencilIcon className="h-3.5 w-3.5" /> Edit
          </button>
          <button
            type="button"
            onClick={() => setAsking(v => !v)}
            disabled={disabled || editing}
            className={EDIT_BUTTON}
            title="Tell the AI how to change this question"
          >
            Ask AI
          </button>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={disabled || editing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-700 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-50"
            title="Replace this question with a new one of the same difficulty"
          >
            <SparkIcon className="h-3.5 w-3.5" /> Regenerate
          </button>
        </div>
      </header>

      {asking && (
        <form
          onSubmit={(e) => { e.preventDefault(); submitAsk(); }}
          className="mb-3 rounded-lg border border-violet-200 bg-violet-50/50 p-3"
        >
          <label className="mb-1.5 block text-xs font-semibold text-violet-800" htmlFor={`ask-${q.id}`}>
            What should {providerName} change in this question?
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={`ask-${q.id}`}
              value={ask}
              onChange={e => setAsk(e.target.value)}
              maxLength={600}
              placeholder="e.g. Make it about useEffect cleanup instead"
              className="input flex-1 text-sm"
              disabled={disabled}
            />
            <Button type="submit" variant="ai" size="sm" disabled={disabled || ask.trim().length < 3}>Apply</Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_ASKS_ONE.map(s => (
              <button key={s} type="button" disabled={disabled} onClick={() => submitAsk(s)}
                className="rounded-full border border-violet-200 bg-white px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-50">
                {s}
              </button>
            ))}
          </div>
        </form>
      )}

      {editing ? (
        <McqEditor q={q} saving={saving} onSave={saveEdit} onCancel={() => setEditing(false)} />
      ) : (
      <>
      <RichText text={q.question} className="text-[0.9375rem] font-medium leading-relaxed text-ink-900" />

      <ol className="mt-3 grid gap-2">
        {q.options.map((opt, i) => {
          const right = i === q.correct;
          return (
            <li
              key={i}
              className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-sm ${
                right ? 'border-pass-500 bg-pass-50 text-pass-700' : 'border-ink-100 bg-ink-50/40 text-ink-700'
              }`}
            >
              <span
                className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
                  right ? 'bg-pass-600 text-white' : 'bg-white text-ink-500 ring-1 ring-ink-200'
                }`}
              >
                {right ? <CheckIcon className="h-3.5 w-3.5" /> : letter(i)}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-relaxed">{opt}</span>
              {right && <span className="flex-shrink-0 text-[11px] font-semibold uppercase tracking-wide">Correct</span>}
            </li>
          );
        })}
      </ol>

      {q.explanation && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowWhy(v => !v)}
            className="text-xs font-medium text-cobalt-700 hover:text-cobalt-800"
          >
            {showWhy ? 'Hide explanation' : 'Why is this correct?'}
          </button>
          {showWhy && (
            <RichText text={q.explanation} className="mt-1.5 rounded-lg bg-cobalt-50/60 p-3 text-sm leading-relaxed text-ink-700" />
          )}
        </div>
      )}
      </>
      )}
    </article>
  );
}

/**
 * "Tell the AI what to change", in the recruiter's own words, for the skill on
 * screen or for every AI-written skill at once.
 */
function RefineBox({
  topic, providerName, instruction, setInstruction, scopeAll, setScopeAll, showScope,
  locked, refining, refinements, onRefine,
}) {
  const type = typeOf(topic);
  const asks = QUICK_ASKS[scopeAll ? 'all' : type] || QUICK_ASKS.mcq;
  const cases = topic.cases?.length || 0;
  const what = type === 'case'
    ? (cases === 1 ? 'this case study' : 'these case studies')
    : 'these questions';
  const placeholder = type === 'case'
    ? 'e.g. Make the case tougher - add a budget cut and an unhappy key customer.'
    : type === 'written'
      ? 'e.g. Make these questions more about handling difficult customers.'
      : `e.g. These ${topic.questions?.length || 10} questions are too simple - make them tougher, with more scenario-based code.`;

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onRefine(); }}
      className="mb-5 rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50 to-white p-4"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="refine-ask" className="flex items-center gap-1.5 text-sm font-semibold text-violet-900">
          <SparkIcon className="h-4 w-4" /> Ask {providerName} to change {scopeAll ? 'all skills' : what}
        </label>
        {showScope && (
          <div className="inline-flex rounded-lg border border-violet-200 bg-white p-0.5 text-xs font-medium">
            {[[false, 'This skill'], [true, 'All skills']].map(([all, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => setScopeAll(all)}
                className={`rounded-md px-2.5 py-1 ${scopeAll === all ? 'bg-violet-600 text-white' : 'text-violet-700 hover:bg-violet-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <textarea
        id="refine-ask"
        value={instruction}
        onChange={e => setInstruction(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onRefine(); }}
        rows={2}
        maxLength={600}
        disabled={locked}
        placeholder={placeholder}
        className="input resize-none bg-white text-sm"
      />
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {asks.map(s => (
          <button
            key={s}
            type="button"
            disabled={locked}
            onClick={() => onRefine(s)}
            className="rounded-full border border-violet-200 bg-white px-3 py-1 text-xs font-medium text-violet-700 transition hover:bg-violet-100 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
        <Button
          type="submit"
          variant="ai"
          size="sm"
          className="ml-auto"
          loading={refining}
          disabled={locked || instruction.trim().length < 3}
        >
          Apply{scopeAll ? ' to all skills' : ''}
        </Button>
      </div>
      {refinements?.length > 0 && (
        <div className="mt-3 border-t border-violet-100 pt-2">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-violet-500">Applied so far</p>
          <ul className="flex flex-wrap gap-1.5">
            {refinements.slice(-5).map((r, i) => (
              <li key={i} className="rounded-md bg-white px-2 py-0.5 text-[11px] text-ink-600 ring-1 ring-violet-100" title={`${r.scope} · ${r.providerLabel}`}>
                “{r.instruction.length > 60 ? `${r.instruction.slice(0, 60)}…` : r.instruction}”
                <span className="text-ink-400"> · {r.scope === 'all' ? 'all skills' : r.scope}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

/** A case study or essay question, with the marking notes the AI will use. */
function OpenItem({ item, index, isCase, updated, disabled, saving, onEdit }) {
  const [showGuide, setShowGuide] = useState(false);
  const [editing, setEditing] = useState(false);

  async function saveEdit(data) {
    const err = await onEdit(data);
    if (!err) setEditing(false);
    return err;
  }

  return (
    <article className={`rounded-xl border bg-white p-4 shadow-xs sm:p-5 ${updated ? 'border-pass-500 ring-1 ring-pass-100' : 'border-ink-200'}`}>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <span className="flex h-7 min-w-[1.75rem] items-center justify-center rounded-full bg-ink-900 px-2 font-mono text-xs font-semibold text-white">
          {index + 1}
        </span>
        {isCase
          ? <span className="font-semibold text-ink-900">{item.title}</span>
          : item.kind && <Badge tone={item.kind === 'situational' ? 'yellow' : 'blue'}>{item.kind}</Badge>}
        {updated && <Badge tone="green">Updated</Badge>}
        <button
          type="button"
          onClick={() => setEditing(true)}
          disabled={disabled || editing}
          className={`ml-auto ${EDIT_BUTTON}`}
          title={isCase ? 'Change the case study yourself' : 'Change the question yourself'}
        >
          <PencilIcon className="h-3.5 w-3.5" /> Edit
        </button>
      </header>
      {editing ? (
        <OpenEditor item={item} isCase={isCase} saving={saving} onSave={saveEdit} onCancel={() => setEditing(false)} />
      ) : (
      <>
      {isCase ? (
        <>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-700">{item.scenario}</p>
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-500">Tasks</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-ink-700">
            {(item.tasks || []).map((t, i) => <li key={i}>{t}</li>)}
          </ol>
        </>
      ) : (
        <RichText text={item.question} className="text-[0.9375rem] font-medium leading-relaxed text-ink-900" />
      )}
      <button type="button" onClick={() => setShowGuide(v => !v)} className="mt-3 text-xs font-medium text-cobalt-700 hover:text-cobalt-800">
        {showGuide ? 'Hide marking guide' : 'How the AI will mark it'}
      </button>
      {showGuide && (
        <div className="mt-2 space-y-2 rounded-lg bg-cobalt-50/60 p-3 text-sm leading-relaxed text-ink-700">
          {isCase ? (
            <>
              <ul className="space-y-1">
                {(item.rubric || []).map((r, i) => (
                  <li key={i}><span className="font-medium text-ink-900">{r.criterion}</span>{r.description ? ` - ${r.description}` : ''}</li>
                ))}
              </ul>
              {item.idealApproach && <p><span className="font-medium text-ink-900">Strong answer: </span>{item.idealApproach}</p>}
            </>
          ) : (
            <>
              {item.idealAnswer && <p><span className="font-medium text-ink-900">Strong answer: </span>{item.idealAnswer}</p>}
              {item.keyPoints?.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-5">{item.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
              )}
            </>
          )}
        </div>
      )}
      </>
      )}
    </article>
  );
}

const TYPE_TAG = {
  code: { cls: 'bg-ink-900 text-white', label: (t) => `${t.challengeCount} coding challenge${t.challengeCount !== 1 ? 's' : ''}` },
  case: { cls: 'bg-emerald-100 text-emerald-700', label: (t) => `${t.cases?.length || 0} case stud${t.cases?.length !== 1 ? 'ies' : 'y'}` },
  written: { cls: 'bg-amber-100 text-amber-700', label: (t) => `${t.questions?.length || 0} essay question${t.questions?.length !== 1 ? 's' : ''}` },
  mcq: { cls: 'bg-violet-100 text-violet-700', label: (t) => `${t.questions?.length || 0} question${t.questions?.length !== 1 ? 's' : ''}` },
};

/**
 * `mode` is 'create' for a new assessment, or 'edit' when the draft holds
 * changes to one that exists - then saving updates it instead of publishing.
 */
export default function QuestionReview({ draft, providers = [], onDraftChange, onPublish, onBack, mode = 'create' }) {
  const editing = mode === 'edit';
  const [active, setActive] = useState(0);
  const [aiProvider, setAiProvider] = useState(draft.aiProvider || providers[0]?.id || '');
  // What is running right now: { kind: 'all' | 'topic' | 'question', topic, question }.
  const [busy, setBusy] = useState(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // The skill-level "tell the AI what to change" box.
  const [instruction, setInstruction] = useState('');
  const [scopeAll, setScopeAll] = useState(false);
  // Questions changed by the last action, marked "Updated" until the next one.
  const [recent, setRecent] = useState(() => new Set());

  const topic = draft.topics[active] || draft.topics[0];
  const refinableTopics = draft.topics.filter(t => REFINABLE.has(typeOf(t)));
  // Everything the AI wrote: MCQ, case studies and written questions.
  const aiTopics = draft.topics.filter(t => t.type !== 'code');
  const totalQuestions = draft.topics.reduce(
    (n, t) => n + (t.type === 'case' ? (t.cases?.length || 0) : t.type === 'code' ? 0 : (t.questions?.length || 0)), 0,
  );
  const locked = !!busy || publishing;

  // The page behind must not scroll while the review covers it.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const providerName = useMemo(
    () => providers.find(p => p.id === aiProvider)?.label || draft.aiProviderLabel || 'AI',
    [providers, aiProvider, draft.aiProviderLabel],
  );

  function fail(err, fallback) {
    setError(err.response?.data?.error || fallback);
  }

  /** Marks the questions that differ between two drafts as "Updated". */
  function markChanged(before, after) {
    const changed = new Set();
    after.topics.forEach((t, ti) => {
      const old = before.topics[ti];
      if (t.type === 'case') {
        (t.cases || []).forEach((c, i) => {
          const was = old?.cases?.[i];
          if (was?.title !== c.title || was?.scenario !== c.scenario) changed.add(`${ti}:${i}`);
        });
        return;
      }
      if (t.type !== 'mcq' && t.type !== 'written') return;
      (t.questions || []).forEach((q, qi) => {
        if (old?.questions?.[qi]?.question !== q.question) changed.add(`${ti}:${qi}`);
      });
    });
    setRecent(changed);
  }

  async function refineSkill(text) {
    const ask = (text ?? instruction).trim();
    if (ask.length < 3) return setError('Tell the AI what to change, e.g. "Make these tougher".');
    setError('');
    const topicIndex = scopeAll ? undefined : active;
    setBusy({ kind: scopeAll ? 'refine-all' : 'refine', topic: topicIndex });
    try {
      const res = await recruiterAPI.refineDraft(draft.id, { instruction: ask, topicIndex, aiProvider });
      markChanged(draft, res.draft);
      onDraftChange(res.draft);
      setInstruction('');
      setNotice(res.unchanged
        ? `Done with ${providerName}. ${res.unchanged} question${res.unchanged !== 1 ? 's' : ''} could not be rewritten and were kept as they were.`
        : `${providerName} updated the questions: "${ask}".`);
    } catch (err) {
      fail(err, 'The AI could not apply that change. Try rephrasing it, or pick another AI model.');
    } finally {
      setBusy(null);
    }
  }

  async function refineOne(topicIndex, questionIndex, ask) {
    setError('');
    setBusy({ kind: 'refine-q', topic: topicIndex, question: questionIndex });
    try {
      const res = await recruiterAPI.refineQuestion(draft.id, topicIndex, questionIndex, ask, aiProvider);
      const topics = draft.topics.map((t, i) => (i !== topicIndex ? t : {
        ...t,
        questions: t.questions.map((q, j) => (j === questionIndex ? res.question : q)),
      }));
      onDraftChange({ ...draft, topics });
      setRecent(new Set([`${topicIndex}:${questionIndex}`]));
      setNotice(`Question ${questionIndex + 1} updated.`);
      return true;
    } catch (err) {
      fail(err, 'The AI could not change that question. Try rephrasing it.');
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function regenerateAll(topicIndex) {
    setError('');
    setBusy({ kind: topicIndex === undefined ? 'all' : 'topic', topic: topicIndex });
    try {
      const res = await recruiterAPI.regenerateDraft(draft.id, { topicIndex, aiProvider });
      markChanged(draft, res.draft);
      onDraftChange(res.draft);
      setNotice(topicIndex === undefined
        ? `All questions regenerated with ${providerName}.`
        : `"${draft.topics[topicIndex].name}" regenerated with ${providerName}.`);
    } catch (err) {
      fail(err, 'Could not regenerate the questions. Try again, or pick another AI model.');
    } finally {
      setBusy(null);
    }
  }

  async function regenerateOne(topicIndex, questionIndex) {
    setError('');
    setBusy({ kind: 'question', topic: topicIndex, question: questionIndex });
    try {
      const res = await recruiterAPI.regenerateQuestion(draft.id, topicIndex, questionIndex, aiProvider);
      const topics = draft.topics.map((t, i) => (i !== topicIndex ? t : {
        ...t,
        questions: t.questions.map((q, j) => (j === questionIndex ? res.question : q)),
      }));
      onDraftChange({ ...draft, topics });
      setRecent(new Set([`${topicIndex}:${questionIndex}`]));
      setNotice(`Question ${questionIndex + 1} replaced.`);
    } catch (err) {
      fail(err, 'Could not regenerate that question. Try again.');
    } finally {
      setBusy(null);
    }
  }

  /**
   * Saves the recruiter's own wording for one question or case. Returns the
   * problem to show in the editor, or null when it was saved.
   */
  async function editItem(topicIndex, itemIndex, data) {
    setError('');
    setBusy({ kind: 'edit', topic: topicIndex, question: itemIndex });
    try {
      const res = await recruiterAPI.editDraftItem(draft.id, topicIndex, itemIndex, data);
      const topics = draft.topics.map((t, i) => {
        if (i !== topicIndex) return t;
        const key = t.type === 'case' ? 'cases' : 'questions';
        return { ...t, [key]: t[key].map((x, j) => (j === itemIndex ? res.item : x)) };
      });
      onDraftChange({ ...draft, topics });
      setRecent(new Set([`${topicIndex}:${itemIndex}`]));
      setNotice(`${draft.topics[topicIndex].type === 'case' ? 'Case study' : 'Question'} ${itemIndex + 1} saved.`);
      return null;
    } catch (err) {
      return err.response?.data?.error || 'Could not save that change. Try again.';
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    setError('');
    setPublishing(true);
    try {
      await onPublish();
    } catch (err) {
      fail(err, 'Could not save the assessment. Try again.');
      setPublishing(false);
    }
  }

  const bigBusy = busy && (
    busy.kind === 'all' || busy.kind === 'refine-all'
    || ((busy.kind === 'topic' || busy.kind === 'refine') && busy.topic === active)
  );
  const refining = busy?.kind === 'refine' || busy?.kind === 'refine-all';
  const refineBox = REFINABLE.has(typeOf(topic)) && (
    <RefineBox
      topic={topic}
      providerName={providerName}
      instruction={instruction}
      setInstruction={setInstruction}
      scopeAll={scopeAll}
      setScopeAll={setScopeAll}
      showScope={refinableTopics.length > 1}
      locked={locked}
      refining={refining}
      refinements={draft.refinements}
      onRefine={refineSkill}
    />
  );

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-900/50 backdrop-blur-sm animate-fade-in sm:p-4 lg:p-8">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review questions"
        className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden bg-paper shadow-lg sm:rounded-2xl"
      >
        {/* ── Header ── */}
        <div className="border-b border-ink-100 bg-white px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">{editing ? 'Review changes' : 'Step 2 of 2 · Review'}</p>
              <h2 className="mt-0.5 truncate font-display text-lg font-semibold text-ink-900 sm:text-xl">
                {draft.position}
              </h2>
              <p className="mt-0.5 text-sm text-ink-500">
                {totalQuestions} question{totalQuestions !== 1 ? 's' : ''} across {draft.topics.length} skill
                {draft.topics.length !== 1 ? 's' : ''}. Check each one - nothing is saved until you {editing ? 'save' : 'publish'}.
              </p>
            </div>
            <button
              type="button"
              onClick={onBack}
              disabled={locked}
              aria-label="Close review and go back to the form"
              className="rounded-lg p-2 text-ink-400 hover:bg-ink-50 hover:text-ink-700 disabled:opacity-40"
            >
              <XIcon />
            </button>
          </div>

          {aiTopics.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-violet-100 bg-violet-50/50 p-2.5">
              <label htmlFor="review-ai" className="pl-1 text-xs font-semibold text-violet-800">AI model</label>
              <select
                id="review-ai"
                value={aiProvider}
                onChange={e => setAiProvider(e.target.value)}
                disabled={locked || providers.length < 2}
                className="rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-sm text-ink-800 focus:border-violet-400 focus:outline-none disabled:opacity-60"
              >
                {providers.length === 0 && <option value={aiProvider}>{draft.aiProviderLabel || 'Default'}</option>}
                {providers.map(p => (
                  <option key={p.id} value={p.id}>{p.label}{p.model ? ` · ${p.model}` : ''}</option>
                ))}
              </select>
              <span className="hidden text-xs text-violet-700/80 md:inline">
                Used for every regenerate below.
              </span>
              <div className="ml-auto">
                <Button variant="ai" size="sm" loading={busy?.kind === 'all'} disabled={locked} onClick={() => regenerateAll()}>
                  {busy?.kind !== 'all' && <SparkIcon className="h-3.5 w-3.5" />} Regenerate all
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* ── Skill list ── */}
          <nav className="flex gap-2 overflow-x-auto border-b border-ink-100 bg-white px-4 py-2 md:w-64 md:flex-shrink-0 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:px-3 md:py-4">
            {draft.topics.map((t, i) => {
              const isActive = i === active;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setActive(i)}
                  className={`flex flex-shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition md:w-full ${
                    isActive ? 'bg-cobalt-50 text-cobalt-800 ring-1 ring-cobalt-200' : 'text-ink-600 hover:bg-ink-50'
                  }`}
                >
                  <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${(TYPE_TAG[t.type] || TYPE_TAG.mcq).cls}`}>
                    {t.type === 'code' ? <CodeIcon className="h-3.5 w-3.5" /> : <SparkIcon className="h-3.5 w-3.5" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.name}</span>
                    <span className="block text-xs text-ink-400">
                      {(TYPE_TAG[t.type] || TYPE_TAG.mcq).label(t)}
                      {Number.isInteger(t.weight) ? ` · ${t.weight}%` : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>

          {/* ── Questions ── */}
          <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            {bigBusy && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-paper/85 backdrop-blur-[2px]">
                <div className="h-12 w-12 animate-spin rounded-full border-4 border-violet-500 border-t-transparent" />
                <p className="font-medium text-ink-800">
                  {refining ? `${providerName} is applying your change…` : `Writing fresh questions with ${providerName}…`}
                </p>
                <p className="text-sm text-ink-500">This usually takes 10-60 seconds.</p>
              </div>
            )}

            {topic.type === 'case' || topic.type === 'written' ? (
              <div className="mx-auto max-w-3xl">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-semibold text-ink-900">
                      {topic.name} <span className="text-sm font-normal text-ink-400">· {topic.type === 'case' ? 'Case study' : 'Essay'}</span>
                    </h3>
                    <p className="text-xs text-ink-500">
                      {topic.type === 'case'
                        ? `Answered in writing, with optional photos of a plan. ${Math.round((topic.timeLimit || 1800) / 60)} minutes.`
                        : draft.varied
                          ? `Each candidate gets a random ${topic.count} of these ${topic.questions.length}. ${Math.round((topic.timePerQuestion || 300) / 60)} min per answer.`
                          : `Every candidate answers these ${topic.questions.length}. ${Math.round((topic.timePerQuestion || 300) / 60)} min per answer.`}
                      {' '}Marked by AI out of 10 each.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy?.kind === 'topic' && busy.topic === active}
                    disabled={locked}
                    onClick={() => regenerateAll(active)}
                  >
                    Regenerate this skill
                  </Button>
                </div>
                {refineBox}
                <div className="grid gap-3">
                  {(topic.type === 'case' ? topic.cases : topic.questions).map((item, i) => (
                    <OpenItem
                      key={`${i}-${(item.title || item.question || '').slice(0, 20)}`}
                      item={item}
                      index={i}
                      isCase={topic.type === 'case'}
                      updated={recent.has(`${active}:${i}`)}
                      disabled={locked}
                      saving={busy?.kind === 'edit' && busy.topic === active && busy.question === i}
                      onEdit={(data) => editItem(active, i, data)}
                    />
                  ))}
                </div>
              </div>
            ) : topic.type === 'code' ? (
              <div className="mx-auto max-w-3xl">
                <div className="mb-4 rounded-xl border border-ink-200 bg-white p-4 text-sm text-ink-600">
                  Coding challenges come from our curated bank rather than the AI, so they are not regenerated here.
                  {draft.varied && ' With different questions per candidate, each candidate is given a random draw from the bank.'}
                </div>
                <div className="grid gap-3">
                  {topic.challenges.map((c, i) => (
                    <article key={i} className="rounded-xl border border-ink-200 bg-white p-4">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="font-semibold text-ink-900">{c.title}</span>
                        {c.difficulty && <Badge tone={DIFF_TONE[c.difficulty] || 'neutral'}>{c.difficulty}</Badge>}
                      </div>
                      <RichText text={c.description} className="text-sm leading-relaxed text-ink-600" />
                    </article>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-semibold text-ink-900">{topic.name}</h3>
                    <p className="text-xs text-ink-500">
                      {draft.varied
                        ? `Each candidate gets a random ${topic.count} of these ${topic.questions.length}, so review them all.`
                        : `Every candidate gets these ${topic.questions.length} questions, in this order.`}
                      {' '}{topic.timePerQuestion}s per question.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy?.kind === 'topic' && busy.topic === active}
                    disabled={locked}
                    onClick={() => regenerateAll(active)}
                  >
                    Regenerate this skill
                  </Button>
                </div>

                {refineBox}

                <div className="grid gap-3">
                  {topic.questions.map((q, qi) => {
                    const thisOne = busy && busy.topic === active && busy.question === qi;
                    return (
                      <QuestionItem
                        key={`${q.id}-${q.question.slice(0, 24)}`}
                        q={q}
                        index={qi}
                        busy={thisOne && (busy.kind === 'question' || busy.kind === 'refine-q')}
                        busyLabel={busy?.kind === 'refine-q' ? 'Applying your change…' : 'Writing a new question…'}
                        disabled={locked}
                        updated={recent.has(`${active}:${qi}`)}
                        providerName={providerName}
                        onRegenerate={() => regenerateOne(active, qi)}
                        onRefine={(ask) => refineOne(active, qi, ask)}
                        onEdit={(data) => editItem(active, qi, data)}
                        saving={busy?.kind === 'edit' && thisOne}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── Footer ── */}
        <div className="border-t border-ink-100 bg-white px-4 py-3 sm:px-6">
          {error && (
            <p className="mb-2 flex items-start gap-2 text-sm font-medium text-fail-600">
              <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" /> {error}
            </p>
          )}
          {notice && !error && (
            <p className="mb-2 flex items-center gap-2 text-sm font-medium text-pass-700">
              <CheckIcon className="h-4 w-4" /> {notice}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={onBack}
              disabled={locked}
              className="text-sm font-medium text-ink-500 hover:text-ink-800 disabled:opacity-40"
            >
              ← Back to edit the form
            </button>
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-ink-400 sm:inline">
                {editing ? 'Looks right? Saving updates the assessment.' : 'Looks right? Publishing creates the assessment.'}
              </span>
              <Button onClick={publish} loading={publishing} disabled={locked} className="px-6">
                {!publishing && <CheckIcon className="h-4 w-4" />} {editing ? 'Save changes' : 'Publish assessment'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
