const LABELS = ['A', 'B', 'C', 'D'];

function getScoreColor(score, total) {
  const pct = score / total;
  if (pct >= 0.8) return { ring: 'text-green-600', bg: 'bg-green-50', border: 'border-green-200', badge: 'bg-green-100 text-green-800' };
  if (pct >= 0.6) return { ring: 'text-yellow-500', bg: 'bg-yellow-50', border: 'border-yellow-200', badge: 'bg-yellow-100 text-yellow-800' };
  return { ring: 'text-red-500', bg: 'bg-red-50', border: 'border-red-200', badge: 'bg-red-100 text-red-800' };
}

function getGrade(score, total) {
  const pct = score / total;
  if (pct >= 0.9) return 'Excellent';
  if (pct >= 0.8) return 'Very Good';
  if (pct >= 0.7) return 'Good';
  if (pct >= 0.6) return 'Average';
  if (pct >= 0.5) return 'Below Average';
  return 'Needs Improvement';
}

export default function ScoreCard({ topicName, score, total, results, onContinue, continueLabel = 'Continue' }) {
  const colors = getScoreColor(score, total);
  const grade = getGrade(score, total);

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Score summary */}
      <div className={`card ${colors.bg} border ${colors.border}`}>
        <div className="text-center space-y-3">
          <p className="break-words text-sm font-medium uppercase tracking-wide text-ink-500">{topicName}</p>
          {/* Steps down on a narrow screen: 6xl is 60px, which with a
              three-digit total ran past the edge of a small phone. */}
          <div className={`text-5xl font-extrabold sm:text-6xl ${colors.ring}`}>
            {score}<span className="text-2xl text-ink-400 sm:text-3xl">/{total}</span>
          </div>
          <span className={`inline-block rounded-full px-4 py-1 text-sm font-semibold ${colors.badge}`}>
            {/* A topic with no questions would divide by zero and print NaN%. */}
            {grade} - {total > 0 ? Math.round((score / total) * 100) : 0}%
          </span>
        </div>
      </div>

      {/* Detailed breakdown */}
      <div className="card">
        <h3 className="font-semibold text-ink-900 mb-4">Question Review</h3>
        <div className="space-y-4">
          {results.map((r, i) => (
            <div key={i} className={`rounded-lg border p-3 sm:p-4 ${r.isCorrect ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
              <div className="mb-2 flex items-start gap-2">
                <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold ${r.isCorrect ? 'bg-green-600 text-white' : 'bg-red-500 text-white'}`}>
                  {r.isCorrect ? '✓' : '✗'}
                </span>
                {/* min-w-0: a flex child will not shrink below its own content
                    width without it, so one long question - a snippet, a URL -
                    pushed this row wider than the phone. */}
                <p className="min-w-0 flex-1 break-words text-sm font-medium text-ink-800">{r.question}</p>
              </div>
              {/* The indent lines up with the text above it, but 32px is a lot
                  of a 360px screen to give away, so it halves on a phone. */}
              <div className="ml-4 space-y-1 break-words text-sm sm:ml-8">
                {r.selectedAnswer !== null && r.selectedAnswer !== undefined && (
                  <p className={`${r.isCorrect ? 'text-green-700' : 'text-red-600'}`}>
                    Your answer: <strong>{LABELS[r.selectedAnswer]}. {r.options[r.selectedAnswer]}</strong>
                  </p>
                )}
                {!r.isCorrect && (
                  <p className="text-green-700">
                    Correct: <strong>{LABELS[r.correctAnswer]}. {r.options[r.correctAnswer]}</strong>
                  </p>
                )}
                {r.explanation && (
                  <p className="text-ink-600 mt-1 italic">{r.explanation}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {onContinue && (
        <div className="text-center">
          <button onClick={onContinue} className="btn-primary text-base px-8 py-3">
            {continueLabel}
          </button>
        </div>
      )}
    </div>
  );
}
