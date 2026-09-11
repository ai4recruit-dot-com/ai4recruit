// The answer key for an assessment.
//
// Only worth having because everyone sits the same paper: one key, checkable
// against any candidate's script. When a recruiter has deliberately turned
// variation on there is no single paper, so every set is shown and labelled
// rather than pretending the first one is the answer.

import { useEffect, useState } from 'react';
import { recruiterAPI, errorMessage } from '../api.js';
import { useToast } from '../lib/toast.jsx';
import { Alert, Badge, Modal, Spinner } from './ui.jsx';

/** Escapes a CSV field: quotes doubled, the whole thing quoted. */
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function toCsv(key) {
  const lines = [['Topic', 'Set', 'No.', 'Question', 'Options', 'Correct answer', 'Explanation'].map(csvCell).join(',')];

  for (const topic of key.topics) {
    if (topic.type !== 'mcq') continue;
    for (const set of topic.sets) {
      set.questions.forEach((q, i) => {
        lines.push([
          topic.name,
          key.varyQuestions ? `Set ${set.setIndex + 1}` : 'All candidates',
          i + 1,
          q.question,
          (q.options || []).map((o, n) => `${String.fromCharCode(65 + n)}. ${o}`).join(' | '),
          q.correctAnswer ?? '',
          q.explanation ?? '',
        ].map(csvCell).join(','));
      });
    }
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

export default function AnswerKey({ assessmentId, position, onClose }) {
  const toast = useToast();
  const [key, setKey] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    recruiterAPI.getAnswerKey(assessmentId)
      .then(data => { if (alive) setKey(data); })
      .catch(err => { if (alive) setError(errorMessage(err, 'The answer key could not be loaded.')); });
    return () => { alive = false; };
  }, [assessmentId]);

  const mcqTopics = (key?.topics || []).filter(t => t.type === 'mcq');
  const codeTopics = (key?.topics || []).filter(t => t.type !== 'mcq');

  return (
    <Modal
      title="Answer key"
      description={position}
      onClose={onClose}
      size="xl"
      footer={
        key && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              download(`answer-key-${assessmentId.slice(0, 8)}.csv`, toCsv(key));
              toast.success('Answer key downloaded.');
            }}
          >
            Download as CSV
          </button>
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
        <div className="space-y-5">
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
              <h3 className="mb-2 font-semibold text-ink-900">{topic.name}</h3>
              <p className="mb-2 text-sm text-ink-500">
                Coding challenges are marked by their tests rather than by a single right answer.
              </p>
              <ul className="space-y-1">
                {topic.challenges.map(c => (
                  <li key={c.id} className="rounded-lg border border-ink-100 px-3 py-2 text-sm text-ink-700">
                    {c.title}
                    {c.difficulty && <span className="ml-2 text-xs text-ink-400">{c.difficulty}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
