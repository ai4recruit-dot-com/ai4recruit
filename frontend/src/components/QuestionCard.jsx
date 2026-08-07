const LABELS = ['A', 'B', 'C', 'D'];

export default function QuestionCard({ question, selected, onSelect, disabled }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-lg font-medium text-ink-900 leading-relaxed whitespace-pre-wrap">
        {question.question}
      </p>
      <div className="grid gap-3 mt-2">
        {question.options.map((option, idx) => {
          const isSelected = selected === idx;
          return (
            <button
              key={idx}
              onClick={() => !disabled && onSelect(idx)}
              disabled={disabled}
              className={`flex items-start gap-3 p-4 rounded-lg border-2 text-left transition-all duration-150
                ${isSelected
                  ? 'border-cobalt-500 bg-cobalt-50'
                  : 'border-ink-200 bg-white hover:border-cobalt-300 hover:bg-cobalt-50/30'
                }
                ${disabled ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}
              `}
            >
              <span
                className={`flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold
                  ${isSelected ? 'bg-cobalt-600 text-white' : 'bg-ink-100 text-ink-600'}
                `}
              >
                {LABELS[idx]}
              </span>
              <span className="text-sm text-ink-800 leading-relaxed">{option}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
