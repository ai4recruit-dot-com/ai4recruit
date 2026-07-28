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
          <p className="text-sm font-medium text-gray-500 uppercase tracking-wide">{topicName}</p>
          <div className={`text-6xl font-extrabold ${colors.ring}`}>
            {score}<span className="text-3xl text-gray-400">/{total}</span>
          </div>
          <span className={`inline-block px-4 py-1 rounded-full text-sm font-semibold ${colors.badge}`}>
            {grade} — {Math.round((score / total) * 100)}%
          </span>
        </div>
      </div>

      {/* Detailed breakdown */}
      <div className="card">
        <h3 className="font-semibold text-gray-900 mb-4">Question Review</h3>
        <div className="space-y-4">
          {results.map((r, i) => (
            <div key={i} className={`rounded-lg border p-4 ${r.isCorrect ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
              <div className="flex items-start gap-2 mb-2">
                <span className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${r.isCorrect ? 'bg-green-600 text-white' : 'bg-red-500 text-white'}`}>
                  {r.isCorrect ? '✓' : '✗'}
                </span>
                <p className="text-sm font-medium text-gray-800">{r.question}</p>
              </div>
              <div className="ml-8 space-y-1 text-sm">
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
                  <p className="text-gray-600 mt-1 italic">{r.explanation}</p>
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
