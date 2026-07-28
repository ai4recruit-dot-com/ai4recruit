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

const MONACO_LANG = {
  javascript: 'javascript',
  python: 'python',
  java: 'java',
  cpp: 'cpp',
  typescript: 'typescript',
  go: 'go',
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
  const [language, setLanguage] = useState('python');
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
    ? runResult.accepted ? 'text-green-600' : 'text-red-500'
    : 'text-gray-400';

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-gray-900 border-b border-gray-700">
        <div className="flex items-center gap-3">
          <select
            value={language}
            onChange={e => handleLangChange(e.target.value)}
            disabled={disabled}
            className="bg-gray-800 text-gray-200 text-xs border border-gray-600 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {LANGUAGES.map(l => (
              <option key={l.value} value={l.value}>{l.label}</option>
            ))}
          </select>
          <span className="text-gray-600 text-xs">{challenge.difficulty}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleRun}
            disabled={running || submitting || disabled}
            className="text-xs bg-gray-700 hover:bg-gray-600 text-gray-200 px-3 py-1.5 rounded border border-gray-600 disabled:opacity-40 transition-colors"
          >
            {running ? '▶ Running...' : '▶ Run'}
          </button>
          <button
            onClick={handleSubmit}
            disabled={running || submitting || disabled}
            className="text-xs bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded disabled:opacity-40 transition-colors font-medium"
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
      <div className="border-t border-gray-700 bg-gray-900" style={{ height: '200px' }}>
        <div className="flex border-b border-gray-700">
          {challenge.testCases.slice(0, 4).map((tc, i) => (
            <button
              key={i}
              onClick={() => setActiveTestCase(i)}
              className={`text-xs px-3 py-2 border-r border-gray-700 transition-colors ${
                activeTestCase === i
                  ? 'bg-gray-800 text-white'
                  : 'text-gray-500 hover:text-gray-300'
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
                <span className="text-gray-500">Input: </span>
                <span className="text-gray-300">{challenge.testCases[activeTestCase]?.input}</span>
              </div>
              <div>
                <span className="text-gray-500">Expected: </span>
                <span className="text-green-400">{runResult.expected}</span>
              </div>
              <div>
                <span className="text-gray-500">Output: </span>
                <span className={runResult.accepted ? 'text-green-400' : 'text-red-400'}>
                  {runResult.stdout || runResult.stderr || '(no output)'}
                </span>
              </div>
              {runResult.time && (
                <div className="text-gray-600">{runResult.time}s runtime</div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5 text-gray-500">
              <div>
                <span>Input: </span>
                <span className="text-gray-400">{challenge.testCases[activeTestCase]?.input}</span>
              </div>
              <div>
                <span>Expected: </span>
                <span className="text-gray-400">{challenge.testCases[activeTestCase]?.expected}</span>
              </div>
              <div className="text-gray-600 mt-2">Click Run to test your code →</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
