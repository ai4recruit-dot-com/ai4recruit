// The answer key for an assessment.
//
// Only worth having because everyone sits the same paper: one key, checkable
// against any candidate's script. When a recruiter has deliberately turned
// variation on there is no single paper, so every set is shown and labelled
// rather than pretending the first one is the answer.
//
// Coding challenges used to appear here as a list of titles with the line
// "marked by their tests" underneath, and the CSV skipped them entirely - a
// coding assessment exported a file containing one header row. They carry the
// brief, the tests and a worked solution in every language the editor offers
// now, because a recruiter reading a candidate's Go submission needs a Go
// answer to read it against.

import { useEffect, useState } from 'react';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { Alert, Badge, Modal, Spinner, CodeIcon, FileTextIcon, CopyIcon } from '../ui/index.jsx';

/* ── CSV ──────────────────────────────────────────────────────────────── */

/** Escapes a CSV field: quotes doubled, the whole thing quoted. */
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const COLUMNS = [
  'Topic', 'Type', 'Set', 'No.', 'Question', 'Options',
  'Correct answer', 'Language', 'Model answer', 'Explanation',
];

/**
 * One row per MCQ question, and one row per coding challenge *per language*.
 *
 * A challenge with six model answers is six rows rather than one row with six
 * solutions crammed into a cell: a spreadsheet can then be filtered to the
 * language a candidate actually answered in, which is the only way this file
 * is useful for marking.
 */
function toCsv(key) {
  const lines = [COLUMNS.map(csvCell).join(',')];
  const setLabel = (i) => (key.appliesToEveryCandidate ? 'All candidates' : `Set ${i + 1}`);

  for (const topic of key.topics || []) {
    if (topic.type === 'mcq') {
      for (const set of topic.sets || []) {
        (set.questions || []).forEach((q, i) => {
          lines.push([
            topic.name, 'MCQ', setLabel(set.setIndex), i + 1,
            q.question,
            (q.options || []).map((o, n) => `${String.fromCharCode(65 + n)}. ${o}`).join(' | '),
            q.correctAnswer ?? '',
            '', '',
            q.explanation ?? '',
          ].map(csvCell).join(','));
        });
      }
      continue;
    }

    (topic.challenges || []).forEach((c, i) => {
      const notes = [
        c.approach,
        c.complexity ? `Complexity: time ${c.complexity.time}; space ${c.complexity.space}` : '',
        c.watchFor ? `Common mistakes: ${c.watchFor}` : '',
        c.note || '',
      ].filter(Boolean).join('\n\n');

      const tests = (c.testCases || []).map(t => `${t.input} -> ${t.expected}`).join(' | ');

      if (!c.solutions?.length) {
        lines.push([
          topic.name, 'Coding', 'All candidates', i + 1,
          c.title, tests, '', '', 'No model answer recorded', notes,
        ].map(csvCell).join(','));
        return;
      }

      for (const s of c.solutions) {
        lines.push([
          topic.name, 'Coding', 'All candidates', i + 1,
          c.title, tests, 'Passes all tests', s.label, s.code, notes,
        ].map(csvCell).join(','));
      }
    });
  }

  return lines.join('\n');
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/* ── MCQ ──────────────────────────────────────────────────────────────── */

function Question({ q, index }) {
  return (
    <li className="rounded-lg border border-ink-100 p-3">
      <p className="text-sm font-medium text-ink-900">
        <span className="text-ink-400">{index + 1}.</span> {q.question}
      </p>
      <ul className="mt-2 space-y-1">
        {(q.options || []).map((opt, i) => {
          const right = i === q.correctIndex;
          return (
            <li
              key={i}
              className={`flex items-start gap-2 rounded px-2 py-1 text-sm ${
                right ? 'bg-green-50 font-medium text-green-900' : 'text-ink-600'
              }`}
            >
              <span className="mt-0.5 text-xs text-ink-400">{String.fromCharCode(65 + i)}</span>
              <span className="flex-1">{opt}</span>
              {right && <span className="text-xs text-green-700">correct</span>}
            </li>
          );
        })}
      </ul>
      {q.explanation && (
        <p className="mt-2 border-t border-ink-100 pt-2 text-xs text-ink-500">{q.explanation}</p>
      )}
    </li>
  );
}

/* ── Coding ───────────────────────────────────────────────────────────── */

/** Strips the markdown a challenge description carries, for plain rendering. */
function plain(md) {
  return String(md || '')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

function Challenge({ c, index }) {
  const [lang, setLang] = useState(c.solutions?.[0]?.id || null);
  const toast = useToast();

  const shown = (c.solutions || []).find(s => s.id === lang) || c.solutions?.[0] || null;

  return (
    <li className="rounded-xl border border-ink-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold text-ink-900">
          <span className="text-ink-400">{index + 1}.</span> {c.title}
        </h4>
        {c.difficulty && <Badge tone="neutral">{c.difficulty}</Badge>}
        {c.timeLimit && (
          <span className="text-xs text-ink-400">{Math.round(c.timeLimit / 60)} min</span>
        )}
      </div>

      {c.description && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-ink-600">The question</summary>
          <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-ink-50 p-3 font-sans text-sm text-ink-700">
            {plain(c.description)}
          </pre>
        </details>
      )}

      {c.approach && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">
            What a good answer does
          </p>
          <p className="mt-1 text-sm text-ink-700">{c.approach}</p>
        </div>
      )}

      {c.complexity && (
        <p className="mt-2 text-xs text-ink-500">
          Complexity - time <strong>{c.complexity.time}</strong>, space <strong>{c.complexity.space}</strong>
        </p>
      )}

      {c.watchFor && (
        <div className="mt-3 rounded-lg border border-amber-100 bg-amber-50/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Common mistakes</p>
          <p className="mt-1 text-sm text-amber-900">{c.watchFor}</p>
        </div>
      )}

      {c.testCases?.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Tests it must pass</p>
          <ul className="mt-1 space-y-0.5">
            {c.testCases.map((t, i) => (
              <li key={i} className="font-mono text-xs text-ink-600">
                {t.input} <span className="text-ink-300">→</span> {t.expected}
              </li>
            ))}
          </ul>
        </div>
      )}

      {c.note && <p className="mt-3 text-xs text-amber-700">{c.note}</p>}

      {/* The model answers, one tab per language the editor offers. */}
      {shown ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="mr-1 text-xs font-semibold uppercase tracking-wide text-ink-400">Model answer</p>
            {c.solutions.map(s => (
              <button
                key={s.id}
                type="button"
                onClick={() => setLang(s.id)}
                className={`rounded-md px-2 py-1 text-xs transition ${
                  s.id === shown.id
                    ? 'bg-cobalt-600 font-medium text-white'
                    : 'bg-ink-50 text-ink-600 hover:bg-ink-100'
                }`}
              >
                {s.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(shown.code)
                  .then(() => toast.success(`${shown.label} answer copied.`))
                  .catch(() => toast.error('Could not copy that to the clipboard.'));
              }}
              className="ml-auto inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-800"
            >
              <CopyIcon /> Copy
            </button>
          </div>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-ink-900 p-3 text-xs leading-relaxed text-ink-50">
            <code>{shown.code}</code>
          </pre>
        </div>
      ) : (
        <Alert tone="warn" className="mt-4" title="No model answer recorded">
          <p className="text-sm">Mark this one against its tests and the notes above.</p>
        </Alert>
      )}

      {c.hints?.length > 0 && (
        <p className="mt-3 text-xs text-ink-400">
          Hints the candidate could see: {c.hints.join('; ')}
        </p>
      )}
    </li>
  );
}

/* ── The panel ────────────────────────────────────────────────────────── */

export default function AnswerKey({ assessmentId, position, onClose }) {
  const toast = useToast();
  const [key, setKey] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let alive = true;
    recruiterAPI.getAnswerKey(assessmentId)
      .then(data => { if (alive) setKey(data); })
      .catch(err => { if (alive) setError(errorMessage(err, 'The answer key could not be loaded.')); });
    return () => { alive = false; };
  }, [assessmentId]);

  const mcqTopics = (key?.topics || []).filter(t => t.type === 'mcq');
  const codeTopics = (key?.topics || []).filter(t => t.type !== 'mcq');

  async function downloadPdf() {
    setDownloading(true);
    try {
      await recruiterAPI.downloadAnswerKey(assessmentId, position);
      toast.success('Answer key downloaded.');
    } catch (err) {
      toast.error(errorMessage(err, 'That answer key could not be generated.'));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Modal
      title="Answer key"
      description={position}
      onClose={onClose}
      size="xl"
      footer={
        key && (
          <>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                download(`answer-key-${assessmentId.slice(0, 8)}.csv`, toCsv(key));
                toast.success('Answer key downloaded as CSV.');
              }}
            >
              <FileTextIcon className="mr-1.5" />
              CSV
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={downloadPdf}
              disabled={downloading}
            >
              <FileTextIcon className="mr-1.5" />
              {downloading ? 'Generating…' : 'PDF'}
            </button>
          </>
        )
      }
    >
      {error && <Alert tone="error" title="Could not load the answer key"><p className="text-sm">{error}</p></Alert>}

      {!key && !error && (
        <div className="flex items-center gap-3 py-8 text-sm text-ink-500">
          <Spinner size="sm" /> Loading the answer key…
        </div>
      )}

      {key && (
        <div className="space-y-6">
          {key.appliesToEveryCandidate ? (
            <Alert tone="success" title="One paper, every candidate">
              <p className="text-sm">These are the exact questions each candidate sees, so this key checks any script.</p>
            </Alert>
          ) : (
            <Alert tone="warn" title="Questions vary by candidate">
              <p className="text-sm">
                This assessment hands out different sets, so check each candidate against the set they were
                given rather than against one key.
              </p>
            </Alert>
          )}

          {mcqTopics.map(topic => (
            <section key={topic.index}>
              <h3 className="mb-2 flex items-center gap-2 font-semibold text-ink-900">
                {topic.name}
                <Badge tone="neutral">
                  {topic.sets[0]?.questions.length || 0} question{topic.sets[0]?.questions.length === 1 ? '' : 's'}
                </Badge>
              </h3>
              {topic.sets.map(set => (
                <div key={set.setIndex} className="mb-3">
                  {!key.appliesToEveryCandidate && (
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-400">
                      Set {set.setIndex + 1}
                    </p>
                  )}
                  <ol className="space-y-2">
                    {set.questions.map((q, i) => <Question key={q.id ?? i} q={q} index={i} />)}
                  </ol>
                </div>
              ))}
            </section>
          ))}

          {codeTopics.map(topic => (
            <section key={topic.index}>
              <h3 className="mb-2 flex items-center gap-2 font-semibold text-ink-900">
                <CodeIcon className="text-ink-400" />
                {topic.name}
                <Badge tone="blue">
                  {topic.challenges.length} coding challenge{topic.challenges.length === 1 ? '' : 's'}
                </Badge>
              </h3>
              <ol className="space-y-3">
                {topic.challenges.map((c, i) => <Challenge key={c.id ?? i} c={c} index={i} />)}
              </ol>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
