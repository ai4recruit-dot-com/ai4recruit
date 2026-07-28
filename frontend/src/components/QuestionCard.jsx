const LABELS = ['A', 'B', 'C', 'D'];

export default function QuestionCard({ question, selected, onSelect, disabled }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-lg font-medium text-gray-900 leading-relaxed whitespace-pre-wrap">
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
                  ? 'border-blue-500 bg-blue-50'
                  : 'border-gray-200 bg-white hover:border-blue-300 hover:bg-blue-50/30'
                }
                ${disabled ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}
              `}
            >
              <span
                className={`flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold
                  ${isSelected ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}
                `}
              >
                {LABELS[idx]}
              </span>
              <span className="text-sm text-gray-800 leading-relaxed">{option}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
