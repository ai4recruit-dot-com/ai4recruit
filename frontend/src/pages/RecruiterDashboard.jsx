import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { recruiterAPI } from '../api.js';
import { clearAuth, getUser } from '../lib/auth.js';

export default function RecruiterDashboard() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const upgraded = searchParams.get('upgraded') === '1';
  const user = getUser();
  const [assessments, setAssessments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [copyMsg, setCopyMsg] = useState('');

  function handleLogout() {
    clearAuth();
    navigate('/login');
  }

  useEffect(() => {
    recruiterAPI.listAssessments()
      .then(setAssessments)
      .catch(() => setError('Failed to load assessments'))
      .finally(() => setLoading(false));
  }, []);

  async function handleDelete(id) {
    if (!confirm('Delete this assessment? This cannot be undone.')) return;
    setDeleting(id);
    try {
      await recruiterAPI.deleteAssessment(id);
      setAssessments(prev => prev.filter(a => a.id !== id));
    } catch {
      alert('Failed to delete');
    } finally {
      setDeleting(null);
    }
  }

  function copyLink(id) {
    const url = `${window.location.origin}/assess/${id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopyMsg(id);
      setTimeout(() => setCopyMsg(''), 2000);
    });
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-600"
            >
              <span aria-hidden="true">←</span>
              <span className="hidden sm:inline">Back</span>
            </Link>
            <div className="w-9 h-9 bg-blue-600 rounded-lg flex items-center justify-center text-white font-bold text-sm">A</div>
            <span className="font-bold text-lg text-gray-900">AI4RECRUIT</span>
            <span className="text-gray-400">|</span>
            <span className="text-sm text-gray-500">Recruiter Dashboard</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-500 hidden sm:block">{user?.name}</span>
            <Link to="/recruiter/interviews" className="btn-secondary text-sm py-2 px-3">
              Live Interviews
            </Link>
            <Link to="/recruiter/new" className="btn-primary flex items-center gap-2">
              <span>+</span> New Assessment
            </Link>
            <button onClick={handleLogout} className="btn-secondary text-sm px-3 py-2">Logout</button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8">
        {upgraded && (
          <div className="mb-6 p-4 bg-green-50 border border-green-200 rounded-xl text-green-800 flex items-center gap-3">
            <span className="text-xl">🎉</span>
            <div>
              <strong>Plan upgraded successfully!</strong> Your new features are now active.
            </div>
          </div>
        )}
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">{error}</div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="animate-spin w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full" />
          </div>
        ) : assessments.length === 0 ? (
          <div className="card text-center py-20">
            <div className="text-5xl mb-4">📋</div>
            <h2 className="text-xl font-semibold text-gray-700 mb-2">No assessments yet</h2>
            <p className="text-gray-500 mb-6">Create your first assessment to start evaluating candidates.</p>
            <Link to="/recruiter/new" className="btn-primary inline-block">Create Assessment</Link>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-gray-500">{assessments.length} assessment{assessments.length !== 1 ? 's' : ''}</p>
            {assessments.map(a => (
              <div key={a.id} className="card hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-1">
                      <h2 className="font-semibold text-gray-900 text-lg">{a.position}</h2>
                      <span className="badge-blue">{a.topics.length} topic{a.topics.length !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 mb-3">
                      {a.topics.map(t => (
                        <span key={t.name} className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-md">{t.name}</span>
                      ))}
                    </div>
                    <div className="flex items-center gap-4 text-sm text-gray-500">
                      <span>Created {new Date(a.createdAt).toLocaleDateString()}</span>
                      <span>•</span>
                      <span>{a.sessionCount} candidate{a.sessionCount !== 1 ? 's' : ''} attempted</span>
                      <span>•</span>
                      <span>{a.completedCount} completed</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={() => copyLink(a.id)}
                      className="btn-secondary text-sm py-1.5 px-3"
                    >
                      {copyMsg === a.id ? '✓ Copied!' : 'Copy Link'}
                    </button>
                    <Link to={`/recruiter/assessments/${a.id}`} className="btn-primary text-sm py-1.5 px-3">
                      View Results
                    </Link>
                    <button
                      onClick={() => handleDelete(a.id)}
                      disabled={deleting === a.id}
                      className="text-red-500 hover:text-red-700 p-1.5 rounded transition-colors"
                      title="Delete"
                    >
                      {deleting === a.id ? '...' : '🗑'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
