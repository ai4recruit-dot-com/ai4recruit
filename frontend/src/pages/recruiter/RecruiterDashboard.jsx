import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { useToast } from '../../lib/toast.jsx';
import AppShell from '../../components/recruiter/AppShell.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import {
  Alert, Badge, Card, EmptyState, LoadingScreen, Pagination, PlusIcon, TrashIcon,
} from '../../components/ui/index.jsx';
import { usePagedList } from '../../lib/usePagedList.js';

// This screen used to carry its own header - its own logo, its own sign-out,
// its own "New assessment" button - while Billing, Offers and Settings sat
// inside the sidebar shell. Two layouts for one product meant the navigation
// appeared and disappeared depending on which recruiter page you were on.
// It now renders inside AppShell like every other recruiter screen, so the
// sidebar, the account block, the status banner and the help widget are the
// same everywhere. Only the chrome changed: the data, the requests and the
// delete flow below are untouched.

export default function RecruiterDashboard() {
  const [searchParams] = useSearchParams();
  const upgraded = searchParams.get('upgraded') === '1';
  const toast = useToast();

  // A page at a time from the API, newest first.
  const list = usePagedList(p => recruiterAPI.listAssessments(p));
  const assessments = list.items;
  const loading = list.loading && !assessments.length && !list.searching;
  const error = list.error;
  const [deleting, setDeleting] = useState(null);
  // The assessment awaiting confirmation, or null. Replaces window.confirm().
  const [pendingDelete, setPendingDelete] = useState(null);
  // Read-only: every assessment stays visible and openable, and only the two
  // controls that change something stop working. The API enforces the same
  // rule, so this is the explanation rather than the barrier.
  const { readOnly } = useAccountStatus();

  async function handleDelete(assessment) {
    setDeleting(assessment.id);
    try {
      await recruiterAPI.deleteAssessment(assessment.id);
      list.reload();
      setPendingDelete(null);
      toast.success(`“${assessment.position}” deleted.`);
    } catch (err) {
      toast.error(errorMessage(err, 'That assessment could not be deleted.'));
    } finally {
      setDeleting(null);
    }
  }

  return (
    <AppShell
      title="Assessments"
      description="Every assessment on this account, and how far each one has got"
      actions={
        readOnly ? null : (
          <Link to="/recruiter/new" className="btn-primary btn-sm">
            <PlusIcon /> New
          </Link>
        )
      }
    >
      {upgraded && (
        <Alert tone="success" title="Plan upgraded" className="mb-6">
          Your new features are active now.
        </Alert>
      )}
      {error && <Alert tone="error" className="mb-6">{error}</Alert>}

      {loading ? (
        <LoadingScreen label="Loading assessments" />
      ) : list.total === 0 && !list.searching ? (
        <EmptyState
          title="No assessments yet"
          description="Create your first assessment to start evaluating candidates."
          action={
            readOnly ? (
              <Link to="/recruiter/billing" className="btn-primary">Reactivate to create assessments</Link>
            ) : (
              <Link to="/recruiter/new" className="btn-primary"><PlusIcon /> Create assessment</Link>
            )
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-500">
              {list.total.toLocaleString()} assessment{list.total !== 1 ? 's' : ''}
            </p>
            {(list.total > 10 || list.query) && (
              <input
                type="search"
                value={list.query}
                onChange={e => list.setQuery(e.target.value)}
                placeholder="Search by title"
                aria-label="Search assessments"
                className="input h-9 max-w-xs py-1.5 text-sm"
              />
            )}
          </div>
          {!list.loading && list.searching && list.total === 0 && (
            <p className="py-6 text-center text-sm text-ink-400">No assessment matches “{list.query.trim()}”.</p>
          )}

          {assessments.map(a => (
            <Card key={a.id} className="transition-shadow hover:shadow-md">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 className="font-display text-lg font-semibold text-ink-900">{a.position}</h2>
                    <Badge tone="blue">{a.topics.length} topic{a.topics.length !== 1 ? 's' : ''}</Badge>
                    {a.round?.number > 1 && <Badge tone="green">Round {a.round.number}</Badge>}
                  </div>

                  <div className="mb-3 flex flex-wrap gap-2">
                    {a.topics.map(t => (
                      <span key={t.name} className="rounded-md bg-ink-100 px-2 py-0.5 text-xs text-ink-600">
                        {t.name}
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-500">
                    <span>Created {new Date(a.createdAt).toLocaleDateString()}</span>
                    <span aria-hidden="true">•</span>
                    <span>{a.sessionCount} candidate{a.sessionCount !== 1 ? 's' : ''} attempted</span>
                    <span aria-hidden="true">•</span>
                    <span>{a.completedCount} completed</span>
                  </div>
                </div>

                <div className="flex flex-shrink-0 items-center gap-2">
                  <Link to={`/recruiter/assessments/${a.id}`} className="btn-primary btn-sm">
                    View
                  </Link>
                  <Link to={`/recruiter/assessments/${a.id}/pipeline`} className="btn-secondary btn-sm">
                    Pipeline
                  </Link>
                  <button
                    onClick={() => setPendingDelete(a)}
                    disabled={deleting === a.id || readOnly}
                    aria-label={`Delete ${a.position}`}
                    title={readOnly ? 'Deleting is paused while this account is deactivated' : 'Delete'}
                    className="rounded-lg p-2 text-ink-400 transition-colors hover:bg-fail-50 hover:text-fail-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-400"
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            </Card>
          ))}
          <Pagination
            page={list.page}
            pages={list.pages}
            total={list.total}
            pageSize={list.pageSize}
            onPage={list.setPage}
            onPageSize={list.setPageSize}
            disabled={list.loading}
          />
        </div>
      )}

      {pendingDelete && (
        <ConfirmDialog
          title="Delete this assessment?"
          confirmLabel={deleting ? 'Deleting…' : 'Delete'}
          loading={deleting === pendingDelete.id}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => handleDelete(pendingDelete)}
        >
          <p className="text-sm text-ink-600 text-pretty">
            <strong className="text-ink-900">{pendingDelete.position}</strong> and everything recorded
            against it - candidate sessions, scores and reports - will be removed. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </AppShell>
  );
}
