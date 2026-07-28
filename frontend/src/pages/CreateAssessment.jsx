import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { recruiterAPI } from '../api.js';

const TIME_OPTIONS = [
  { label: '30 seconds', value: 30 },
  { label: '45 seconds', value: 45 },
  { label: '1 minute', value: 60 },
  { label: '90 seconds', value: 90 },
  { label: '2 minutes', value: 120 },
];

const EXPERIENCE_LEVELS = [
  { value: 'junior', label: 'Junior (0–2 yrs)' },
  { value: 'mid', label: 'Mid (2–5 yrs)' },
  { value: 'senior', label: 'Senior (5+ yrs)' },
  { value: 'lead', label: 'Lead / Staff (8+ yrs)' },
];

const TOPIC_BANK = {
  Frontend: ['React', 'JavaScript', 'TypeScript', 'CSS & Tailwind', 'Next.js', 'Vue.js', 'Web Performance'],
  Backend: ['Node.js', 'REST API Design', 'SQL & Databases', 'PostgreSQL', 'System Design', 'Docker', 'Redis'],
  'Data Engineering': ['Python', 'SQL', 'Apache Spark', 'Data Pipelines', 'dbt', 'Airflow', 'Machine Learning Basics'],
  DevOps: ['Kubernetes', 'CI/CD', 'AWS', 'Terraform', 'Linux', 'Networking Basics', 'Monitoring & Observability'],
  Mobile: ['React Native', 'iOS (Swift)', 'Android (Kotlin)', 'Flutter', 'Mobile UI Patterns'],
};

function TopicRow({ topic, index, onChange, onRemove, canRemove, defaults }) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const isCode = topic.type === 'code';

  const diff = topic.difficulty || {};
  const diffTotal = isCode
    ? null
    : (diff.easy ?? defaults.difficulty.easy) +
      (diff.medium ?? defaults.difficulty.medium) +
      (diff.hard ?? defaults.difficulty.hard);

  const hasOverride =
    topic.experienceLevel || (topic.focusArea && topic.focusArea.trim()) || topic.difficulty;

  return (
    <div className="flex items-start gap-3 p-4 bg-gray-50 rounded-lg border border-gray-200">
      <div className="flex-shrink-0 w-6 h-6 bg-blue-600 text-white rounded-full flex items-center justify-center text-xs font-bold mt-2">
        {index + 1}
      </div>
      <div className="flex-1 space-y-3">
        {/* Type toggle */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onChange(index, 'type', 'mcq')}
            className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
              topic.type !== 'code'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-gray-600 border-gray-300 hover:border-blue-300'
            }`}
          >
            MCQ
          </button>
          <button
            type="button"
            onClick={() => onChange(index, 'type', 'code')}
            className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
              topic.type === 'code'
                ? 'bg-purple-600 text-white border-purple-600'
                : 'bg-white text-gray-600 border-gray-300 hover:border-purple-300'
            }`}
          >
            Code Challenge
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Topic / Skill</label>
            <input
              type="text"
              value={topic.name}
              onChange={e => onChange(index, 'name', e.target.value)}
              placeholder="e.g., JavaScript, React, SQL"
              className="input"
            />
          </div>
          {topic.type === 'code' ? (
            <div>
              <label className="label">Time Limit</label>
              <select
                value={topic.timeLimit || 2700}
                onChange={e => onChange(index, 'timeLimit', Number(e.target.value))}
                className="input"
              >
                <option value={900}>15 minutes</option>
                <option value={1800}>30 minutes</option>
                <option value={2700}>45 minutes</option>
                <option value={3600}>60 minutes</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="label">Time per Question</label>
              <select
                value={topic.timePerQuestion}
                onChange={e => onChange(index, 'timePerQuestion', Number(e.target.value))}
                className="input"
              >
                {TIME_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          )}
        </div>
        {topic.type === 'code' && (
          <p className="text-xs text-purple-600 bg-purple-50 px-3 py-1.5 rounded-lg border border-purple-100">
            Candidates will write real code in a browser editor. Questions are auto-selected from our curated challenge bank for this topic.
          </p>
        )}

        {!isCode && (
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced(v => !v)}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 transition-colors flex items-center gap-1"
            >
              {showAdvanced ? '▾' : '▸'} Advanced — override defaults for this topic
              {hasOverride && !showAdvanced && (
                <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700">custom</span>
              )}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 p-3 bg-white rounded-lg border border-gray-200">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="label">Experience Level</label>
                    <select
                      value={topic.experienceLevel || ''}
                      onChange={e => onChange(index, 'experienceLevel', e.target.value || undefined)}
                      className="input"
                    >
                      <option value="">
                        Use default{defaults.experienceLevelLabel ? ` (${defaults.experienceLevelLabel})` : ''}
                      </option>
                      {EXPERIENCE_LEVELS.map(l => (
                        <option key={l.value} value={l.value}>{l.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Focus Area</label>
                    <input
                      type="text"
                      value={topic.focusArea || ''}
                      onChange={e => onChange(index, 'focusArea', e.target.value || undefined)}
                      placeholder={defaults.focusArea || 'e.g., hooks & state management'}
                      className="input"
                    />
                  </div>
                </div>

                <div>
                  <label className="label">
                    Difficulty mix{' '}
                    <span className="text-gray-400 font-normal">
                      ({diffTotal} question{diffTotal !== 1 ? 's' : ''} total)
                    </span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {['easy', 'medium', 'hard'].map(level => (
                      <div key={level}>
                        <span className="block text-[11px] text-gray-500 capitalize mb-1">{level}</span>
                        <input
                          type="number"
                          min="0"
                          max="20"
                          value={diff[level] ?? defaults.difficulty[level]}
                          onChange={e => {
                            const next = { ...(topic.difficulty || { ...defaults.difficulty }) };
                            next[level] = Math.max(0, Number(e.target.value) || 0);
                            onChange(index, 'difficulty', next);
                          }}
                          className="input py-1.5"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {hasOverride && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange(index, 'experienceLevel', undefined);
                      onChange(index, 'focusArea', undefined);
                      onChange(index, 'difficulty', undefined);
                    }}
                    className="text-xs text-gray-400 hover:text-red-500 transition-colors"
                  >
                    Reset to assessment defaults
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {canRemove && (
        <button
          type="button"
          onClick={() => onRemove(index)}
          className="flex-shrink-0 text-gray-400 hover:text-red-500 transition-colors mt-2 text-lg"
        >
          ×
        </button>
      )}
    </div>
  );
}

export default function CreateAssessment() {
  const navigate = useNavigate();
  const [position, setPosition] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('mid');
  const [focusArea, setFocusArea] = useState('');
  const [difficulty, setDifficulty] = useState({ easy: 3, medium: 4, hard: 3 });
  const [instructions, setInstructions] = useState('');
  const [passingScore, setPassingScore] = useState('');
  const [topics, setTopics] = useState([{ name: '', timePerQuestion: 60 }]);
  const [expiresAt, setExpiresAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState(null);

  const defaultDiffTotal = difficulty.easy + difficulty.medium + difficulty.hard;
  const expLabel = EXPERIENCE_LEVELS.find(l => l.value === experienceLevel)?.label || '';
  const topicDefaults = { experienceLevelLabel: expLabel, focusArea: focusArea.trim(), difficulty };

  // Total questions = sum of each topic's resolved difficulty mix (MCQ topics only).
  const totalQuestions = topics.reduce((sum, t) => {
    if (t.type === 'code') return sum;
    const d = t.difficulty || difficulty;
    return sum + (d.easy ?? difficulty.easy) + (d.medium ?? difficulty.medium) + (d.hard ?? difficulty.hard);
  }, 0);

  function addTopic() { setTopics(prev => [...prev, { name: '', timePerQuestion: 60 }]); }
  function removeTopic(idx) { setTopics(prev => prev.filter((_, i) => i !== idx)); }
  function updateTopic(idx, field, value) {
    setTopics(prev => prev.map((t, i) => i === idx ? { ...t, [field]: value } : t));
  }

  function addSuggestedTopic(name) {
    const alreadyAdded = topics.some(t => t.name.toLowerCase() === name.toLowerCase());
    if (alreadyAdded) return;
    const hasEmpty = topics.findIndex(t => !t.name.trim());
    if (hasEmpty !== -1) {
      updateTopic(hasEmpty, 'name', name);
    } else {
      setTopics(prev => [...prev, { name, timePerQuestion: 60 }]);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!position.trim()) return setError('Please enter a position title');
    if (topics.some(t => !t.name.trim())) return setError('Please fill in all topic names');

    setLoading(true);
    try {
      const data = await recruiterAPI.createAssessment({
        position,
        experienceLevel,
        focusArea: focusArea.trim() || undefined,
        difficulty,
        instructions: instructions.trim() || undefined,
        passingScore: passingScore === '' ? undefined : Number(passingScore),
        topics,
        expiresAt: expiresAt || null,
      });
      navigate(`/recruiter/assessments/${data.id}?created=1`);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create assessment. Check your API key.');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-4">
          <Link to="/recruiter" className="text-gray-400 hover:text-gray-600 transition-colors">← Back</Link>
          <h1 className="font-bold text-lg text-gray-900">Create Assessment</h1>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8">
        <div className="card mb-6">
          <div className="flex items-start gap-3 text-sm text-blue-700 bg-blue-50 border border-blue-200 rounded-lg p-4">
            <span className="text-lg">🤖</span>
            <div>
              <strong>AI-powered question generation.</strong> For each topic you add, the system automatically generates 10 multiple choice questions using AI. This may take 10–30 seconds per topic.
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Position */}
          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-4">Position Details</h2>
            <div className="space-y-4">
              <div>
                <label className="label">Job Title / Position *</label>
                <input
                  type="text"
                  value={position}
                  onChange={e => setPosition(e.target.value)}
                  placeholder="e.g., Frontend Developer, Data Analyst, DevOps Engineer"
                  className="input"
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">Experience Level</label>
                  <select
                    value={experienceLevel}
                    onChange={e => setExperienceLevel(e.target.value)}
                    className="input"
                  >
                    {EXPERIENCE_LEVELS.map(l => (
                      <option key={l.value} value={l.value}>{l.label}</option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">Calibrates how hard the AI makes questions.</p>
                </div>
                <div>
                  <label className="label">
                    Focus Area <span className="text-gray-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={focusArea}
                    onChange={e => setFocusArea(e.target.value)}
                    placeholder="e.g., performance, security, testing"
                    className="input"
                  />
                  <p className="text-xs text-gray-500 mt-1">Steers questions toward a theme across topics.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Assessment settings */}
          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-1">Assessment Settings</h2>
            <p className="text-xs text-gray-500 mb-4">Defaults for every topic. Override any topic individually below.</p>

            <div className="space-y-4">
              <div>
                <label className="label">
                  Default Difficulty Mix{' '}
                  <span className="text-gray-400 font-normal">({defaultDiffTotal} questions per topic)</span>
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {['easy', 'medium', 'hard'].map(level => (
                    <div key={level}>
                      <span className="block text-xs text-gray-500 capitalize mb-1">{level}</span>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        value={difficulty[level]}
                        onChange={e =>
                          setDifficulty(d => ({ ...d, [level]: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="input"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">
                    Passing Score <span className="text-gray-400 font-normal">(optional)</span>
                  </label>
                  <div className="relative max-w-[8rem]">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={passingScore}
                      onChange={e => setPassingScore(e.target.value)}
                      placeholder="70"
                      className="input pr-8"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">%</span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">Threshold shown on candidate results.</p>
                </div>
              </div>

              <div>
                <label className="label">
                  Instructions for Candidates <span className="text-gray-400 font-normal">(optional)</span>
                </label>
                <textarea
                  value={instructions}
                  onChange={e => setInstructions(e.target.value)}
                  placeholder="e.g., Answer without external help. You cannot go back to previous questions."
                  rows={3}
                  className="input resize-none"
                />
              </div>
            </div>
          </div>

          {/* Topic suggestions */}
          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-1">Quick Topic Suggestions</h2>
            <p className="text-xs text-gray-500 mb-3">Click a category, then click topics to add them instantly</p>
            <div className="flex flex-wrap gap-2 mb-3">
              {Object.keys(TOPIC_BANK).map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(activeCategory === cat ? null : cat)}
                  className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
                    activeCategory === cat
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-600 border-gray-300 hover:border-blue-400 hover:text-blue-600'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            {activeCategory && (
              <div className="flex flex-wrap gap-2 p-3 bg-blue-50 rounded-lg border border-blue-100">
                {TOPIC_BANK[activeCategory].map(name => {
                  const added = topics.some(t => t.name.toLowerCase() === name.toLowerCase());
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => addSuggestedTopic(name)}
                      disabled={added}
                      className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${
                        added
                          ? 'bg-green-100 text-green-700 border-green-300 cursor-default'
                          : 'bg-white text-blue-700 border-blue-300 hover:bg-blue-600 hover:text-white hover:border-blue-600'
                      }`}
                    >
                      {added ? `✓ ${name}` : `+ ${name}`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Topics */}
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-gray-900">Topics / Skills to Assess</h2>
              <span className="text-sm text-gray-500">{topics.length} topic{topics.length !== 1 ? 's' : ''} · {totalQuestions} question{totalQuestions !== 1 ? 's' : ''} total</span>
            </div>
            <div className="space-y-3">
              {topics.map((t, i) => (
                <TopicRow
                  key={i}
                  topic={t}
                  index={i}
                  onChange={updateTopic}
                  onRemove={removeTopic}
                  canRemove={topics.length > 1}
                  defaults={topicDefaults}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={addTopic}
              className="mt-4 w-full border-2 border-dashed border-gray-300 text-gray-500 hover:border-blue-400 hover:text-blue-600 rounded-lg py-3 text-sm font-medium transition-colors"
            >
              + Add Another Topic
            </button>
          </div>

          {/* Expiry */}
          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-1">Link Expiry <span className="text-gray-400 font-normal text-sm">(optional)</span></h2>
            <p className="text-xs text-gray-500 mb-3">Candidates will see an "expired" message after this date</p>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={e => setExpiresAt(e.target.value)}
              className="input max-w-xs"
              min={new Date().toISOString().slice(0, 16)}
            />
          </div>

          {error && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">{error}</div>
          )}

          {loading && (
            <div className="card text-center py-8">
              <div className="animate-spin w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full mx-auto mb-4" />
              <p className="font-medium text-gray-700">Generating questions with AI...</p>
              <p className="text-sm text-gray-500 mt-1">Creating {totalQuestions} questions across {topics.length} topic{topics.length !== 1 ? 's' : ''}. This may take a moment.</p>
            </div>
          )}

          <div className="flex gap-3 justify-end">
            <Link to="/recruiter" className="btn-secondary">Cancel</Link>
            <button type="submit" disabled={loading} className="btn-primary px-8">
              {loading ? 'Generating...' : `Generate Assessment (${totalQuestions} question${totalQuestions !== 1 ? 's' : ''})`}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
