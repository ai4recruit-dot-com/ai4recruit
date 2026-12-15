import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { openingAPI, errorMessage } from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { useToast } from '../../lib/toast.jsx';
import { extractPdfText } from '../../lib/readDocument.js';
import AppShell from '../../components/recruiter/AppShell.jsx';
import { ReadOnlyNotice } from '../../components/recruiter/AccountStatusBanner.jsx';
import {
  Badge, Button, EmptyState, Modal, Pagination, Skeleton, PlusIcon, FileTextIcon,
} from '../../components/ui/index.jsx';
import { useLocalPage } from '../../lib/useLocalPage.js';

const JD_MAX = 12000;

/**
 * Job openings: one per job posted on LinkedIn, Indeed, Naukri, Internshala
 * or anywhere else. Each one collects the resumes that came in for it and
 * ranks them against its description.
 */
export default function Openings() {
  const [openings, setOpenings] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const { readOnly } = useAccountStatus();
  const paging = useLocalPage(openings || []);

  useEffect(() => {
    openingAPI.list()
      .then(setOpenings)
      .catch(err => setError(errorMessage(err, 'Your job openings could not be loaded.')));
  }, []);

  return (
    <AppShell
      title="Job openings"
      description="Resumes from every job site, ranked against your job description"
      actions={(
        <button
          type="button"
          onClick={() => setCreating(true)}
          disabled={readOnly}
          className="btn-primary btn-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusIcon /> <span className="hidden sm:inline">New job opening</span>
        </button>
      )}
    >
      <div className="space-y-6">
        <ReadOnlyNotice action="Creating job openings" />
        {error && <p className="text-sm text-fail-600">{error}</p>}

        {!openings && !error && (
          <div className="space-y-3">
            {[0, 1, 2].map(i => <Skeleton key={i} className="h-20" />)}
          </div>
        )}

        {openings && openings.length === 0 && (
          <EmptyState
            title="No job openings yet"
            description="Add the job description, then upload the resumes you received or share the apply link on your job posts. Every resume is read and ranked for you."
            action={<Button onClick={() => setCreating(true)} disabled={readOnly}><PlusIcon className="mr-1.5" /> New job opening</Button>}
          />
        )}

        {openings && openings.length > 0 && (
          <div className="card p-0">
            <ul className="divide-y divide-ink-100">
              {paging.items.map(o => (
                <li key={o.id}>
                  <Link to={`/recruiter/jobs/${o.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-ink-50/60">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium text-ink-900">
                        <span className="truncate">{o.title}</span>
                        <Badge tone={o.status === 'closed' ? 'neutral' : 'green'}>{o.status === 'closed' ? 'Closed' : 'Open'}</Badge>
                      </p>
                      <p className="mt-0.5 text-xs text-ink-500">
                        {o.location ? `${o.location} · ` : ''}
                        Created {new Date(o.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                        {o.requirements?.mustHave?.length ? ` · ${o.requirements.mustHave.slice(0, 4).join(', ')}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-5 text-right text-sm tabular-nums">
                      <Count label="Applicants" value={o.counts?.total} />
                      <Count label="Shortlisted" value={o.counts?.shortlisted} />
                      <Count label="Invited" value={o.counts?.invited} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="px-5 pb-3"><Pagination {...paging.pager} /></div>
          </div>
        )}
      </div>

      {creating && <NewOpening onClose={() => setCreating(false)} />}
    </AppShell>
  );
}

function Count({ label, value }) {
  return (
    <div>
      <p className="font-display text-lg font-semibold text-ink-900">{value ?? 0}</p>
      <p className="text-2xs uppercase tracking-wide text-ink-400">{label}</p>
    </div>
  );
}

function NewOpening({ onClose }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  async function readPdf(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) return setProblem('Upload the job description as a PDF, or paste it.');
    setReading(true);
    setProblem('');
    try {
      const text = (await extractPdfText(file)).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (text.length < 30) setProblem('No text could be read from that PDF. Paste the description instead.');
      else setDescription(text.slice(0, JD_MAX));
    } catch {
      setProblem('That PDF could not be read. Paste the description instead.');
    } finally {
      setReading(false);
    }
    return undefined;
  }

  async function save() {
    if (!title.trim()) return setProblem('Give the job a title.');
    if (description.trim().length < 120) return setProblem('Paste the full job description. It is what every resume is scored against.');
    setSaving(true);
    setProblem('');
    try {
      const opening = await openingAPI.create({ title: title.trim(), location: location.trim(), description: description.trim() });
      navigate(`/recruiter/jobs/${opening.id}?created=1`);
    } catch (err) {
      toast.error(errorMessage(err, 'The job opening could not be created.'));
      setSaving(false);
    }
    return undefined;
  }

  return (
    <Modal
      title="New job opening"
      description="The description is read for the must-have skills and experience. You can change them afterwards."
      onClose={saving ? undefined : onClose}
      size="lg"
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary btn-sm">Cancel</button>
          <Button onClick={save} loading={saving} disabled={saving || reading}>
            {saving ? 'Reading the description…' : 'Create job opening'}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-ink-700">Job title</span>
            <input className="input w-full" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. React Frontend Developer" maxLength={160} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-ink-700">Location <span className="font-normal text-ink-400">(optional)</span></span>
            <input className="input w-full" value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Pune or Remote" maxLength={120} />
          </label>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-ink-700">Job description</span>
            <label className={`btn-ghost btn-sm cursor-pointer ${reading ? 'pointer-events-none opacity-50' : ''}`}>
              <FileTextIcon className="mr-1.5" /> {reading ? 'Reading…' : 'Upload a PDF'}
              <input type="file" accept=".pdf" className="hidden" onChange={readPdf} />
            </label>
          </div>
          <textarea
            className="input min-h-[220px] w-full font-normal"
            value={description}
            onChange={e => setDescription(e.target.value.slice(0, JD_MAX))}
            placeholder="Paste the job description you posted on LinkedIn, Naukri, Indeed or Internshala."
          />
          <p className="mt-1 text-right text-2xs tabular-nums text-ink-400">{description.length.toLocaleString()} / {JD_MAX.toLocaleString()}</p>
        </div>
        {problem && <p className="text-sm text-fail-600">{problem}</p>}
      </div>
    </Modal>
  );
}
