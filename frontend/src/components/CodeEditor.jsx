import { useRef, useState } from 'react';
import Editor from '@monaco-editor/react';

const LANGUAGES = [
  { value: 'javascript', label: 'JavaScript (Node.js)' },
  { value: 'python', label: 'Python 3' },
  { value: 'java', label: 'Java' },
  { value: 'cpp', label: 'C++ 17' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'go', label: 'Go' },
];

/** Anything a challenge can be written in that the list above does not carry. */
const EXTRA_LANGUAGES = {
  sql: { value: 'sql', label: 'SQL' },
};

/**
 * The languages offered for this particular challenge.
 *
 * The fixed six above plus whatever the challenge's own starter code is written
 * in. A SQL challenge ships SQL starter code, and SQL was not in the list — so
 * the one question that can only be answered in SQL offered every language
 * except SQL, and the candidate had to type a query into an editor set to
 * JavaScript. Judge0 has always been able to run it.
 *
 * Purely additive: no challenge loses an option it had.
 */
function languagesFor(challenge) {
  const extra = Object.keys(challenge?.starterCode || {})
    .filter(lang => EXTRA_LANGUAGES[lang] && !LANGUAGES.some(l => l.value === lang))
    .map(lang => EXTRA_LANGUAGES[lang]);
  return [...LANGUAGES, ...extra];
}

const MONACO_LANG = {
  javascript: 'javascript',
  python: 'python',
  java: 'java',
  cpp: 'cpp',
  typescript: 'typescript',
  go: 'go',
  sql: 'sql',
};

export default function CodeEditor({
  challenge,
  onRun,
  onSubmit,
  running,
  submitting,
  runResult,
  disabled,
}) {
  const languages = languagesFor(challenge);
  // Python unless the challenge cannot be answered in it — a SQL challenge
  // opening on Python starter code that does not exist left the candidate with
  // an empty editor and no hint which language was wanted.
  const [language, setLanguage] = useState(
    () => (challenge.starterCode?.python || !languages.some(l => challenge.starterCode?.[l.value])
      ? 'python'
      : languages.find(l => challenge.starterCode?.[l.value]).value)
  );
  const [code, setCode] = useState(
    () => challenge.starterCode?.[language] || challenge.starterCode?.python || '# Write your solution here\n'
  );
  const [activeTestCase, setActiveTestCase] = useState(0);
  const editorRef = useRef(null);

  function handleLangChange(lang) {
    setLanguage(lang);
    setCode(challenge.starterCode?.[lang] || `# Write your solution here\n`);
  }

  function handleRun() {
    onRun({ code, language, testCaseIndex: activeTestCase });
  }

  function handleSubmit() {
    onSubmit({ code, language });
  }

  const statusColor = runResult
    ? runResult.accepted ? 'text-pass-500' : 'text-fail-500'
    : 'text-ink-400';

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-ink-900 border-b border-ink-700">
        <div className="flex items-center gap-3">
          <select
            value={language}
            onChange={e => handleLangChange(e.target.value)}
            disabled={disabled}
            className="bg-ink-800 text-ink-200 text-xs border border-ink-600 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-cobalt-500"
          >
            {languages.map(l => (
              <option key={l.value} value={l.value}>{l.label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleRun}
            disabled={running || submitting || disabled}
            className="text-xs bg-ink-700 hover:bg-ink-600 text-ink-200 px-3 py-1.5 rounded border border-ink-600 disabled:opacity-40 transition-colors"
          >
            {running ? '▶ Running...' : '▶ Run'}
          </button>
          <button
            onClick={handleSubmit}
            disabled={running || submitting || disabled}
            className="text-xs bg-cobalt-600 hover:bg-cobalt-700 text-white px-3 py-1.5 rounded disabled:opacity-40 transition-colors font-medium"
          >
            {submitting ? 'Submitting...' : 'Submit →'}
          </button>
        </div>
      </div>

      {/* Monaco Editor */}
      <div className="flex-1 min-h-0">
        <Editor
          height="100%"
          language={MONACO_LANG[language] || 'python'}
          value={code}
          onChange={val => setCode(val || '')}
          theme="vs-dark"
          options={{
            fontSize: 13,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            lineNumbers: 'on',
            folding: true,
            automaticLayout: true,
            tabSize: 2,
            readOnly: disabled,
          }}
          onMount={editor => { editorRef.current = editor; }}
        />
      </div>

      {/* Test cases + output panel */}
      <div className="border-t border-ink-700 bg-ink-900" style={{ height: '200px' }}>
        <div className="flex border-b border-ink-700">
          {challenge.testCases.slice(0, 4).map((tc, i) => (
            <button
              key={i}
              onClick={() => setActiveTestCase(i)}
              className={`text-xs px-3 py-2 border-r border-ink-700 transition-colors ${
                activeTestCase === i
                  ? 'bg-ink-800 text-white'
                  : 'text-ink-500 hover:text-ink-300'
              }`}
            >
              Case {i + 1}
            </button>
          ))}
          {runResult && (
            <span className={`ml-auto text-xs px-3 py-2 font-medium ${statusColor}`}>
              {runResult.accepted ? '✓ Accepted' : '✗ Wrong Answer'}
            </span>
          )}
        </div>

        <div className="p-3 h-full overflow-auto font-mono text-xs">
          {runResult ? (
            <div className="space-y-1.5">
              <div>
                <span className="text-ink-500">Input: </span>
                <span className="text-ink-300">{challenge.testCases[activeTestCase]?.input}</span>
              </div>
              <div>
                <span className="text-ink-500">Expected: </span>
                <span className="text-pass-500">{runResult.expected}</span>
              </div>
              <div>
                <span className="text-ink-500">Output: </span>
                <span className={runResult.accepted ? 'text-pass-500' : 'text-fail-500'}>
                  {runResult.stdout || runResult.stderr || '(no output)'}
                </span>
              </div>
              {runResult.time && (
                <div className="text-ink-600">{runResult.time}s runtime</div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5 text-ink-500">
              <div>
                <span>Input: </span>
                <span className="text-ink-400">{challenge.testCases[activeTestCase]?.input}</span>
              </div>
              <div>
                <span>Expected: </span>
                <span className="text-ink-400">{challenge.testCases[activeTestCase]?.expected}</span>
              </div>
              <div className="text-ink-600 mt-2">Click Run to test your code →</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
