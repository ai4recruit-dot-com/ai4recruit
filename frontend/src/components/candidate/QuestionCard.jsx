import { CheckIcon } from '../ui/index.jsx';

/* Option letters are generated rather than taken from a fixed A–D list, so a
   question with five or more options still labels every choice. */
function optionLabel(index) {
  return String.fromCharCode(65 + index);
}

export default function QuestionCard({ question, selected, onSelect, disabled }) {
  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <legend className="sr-only">Choose one answer</legend>
      {/* whitespace-pre-wrap keeps the deliberate line breaks a generated
          question sometimes has. On its own it also preserves an over-long
          token - a snippet, a URL, an identifier - which then runs off the
          side of a phone. break-words lets exactly those break, and nothing
          else.

          The size steps up rather than down: 15px on a phone is the smallest
          a question should be read at, and long questions are the ones that
          need the room most. */}
      <p className="whitespace-pre-wrap break-words text-[0.9375rem] font-medium leading-relaxed text-ink-900 sm:text-base lg:text-lg">
        {question.question}
      </p>
      <div role="radiogroup" aria-label="Answer options" className="mt-2 grid gap-2.5">
        {question.options.map((option, idx) => {
          const isSelected = selected === idx;
          return (
            <button
              key={idx}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => !disabled && onSelect(idx)}
              disabled={disabled}
              className={`group flex w-full items-start gap-2.5 rounded-lg border p-3 text-left transition-all duration-150 sm:gap-3 sm:p-3.5
                ${isSelected
                  ? 'border-cobalt-600 bg-cobalt-50 shadow-xs ring-1 ring-cobalt-600/20'
                  : 'border-ink-200 bg-white hover:border-cobalt-300 hover:bg-cobalt-50/40'
                }
                ${disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}
              `}
            >
              <span
                className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold transition-colors
                  ${isSelected
                    ? 'bg-cobalt-600 text-white'
                    : 'bg-ink-100 text-ink-600 group-hover:bg-cobalt-100 group-hover:text-cobalt-700'
                  }
                `}
              >
                {isSelected ? <CheckIcon className="h-4 w-4" /> : optionLabel(idx)}
              </span>
              {/* min-w-0 is the fix, and it is not optional.
                  A flex child defaults to min-width:auto, which means it
                  refuses to shrink below the width of its own content - so one
                  long option without spaces pushed this row wider than the
                  screen no matter what wrapping the text was allowed. */}
              <span
                className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed ${
                  isSelected ? 'text-cobalt-900' : 'text-ink-800'
                }`}
              >
                {option}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
