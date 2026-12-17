import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { applyAPI, errorMessage } from '../../api.js';
import { useSeo } from '../../lib/seo.js';
import { extractPdfText, extractDocxText } from '../../lib/readDocument.js';
import { Alert, Button, Logo, CheckIcon, FileTextIcon } from '../../components/ui/index.jsx';

/**
 * The page a job post's "apply" button opens. The applicant gives a name, an
 * email and their resume, and agrees to it being screened for this job. No
 * account; the resume is read in the browser and only its text is sent.
 */
export default function Apply() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const source = params.get('src') || 'apply-link';
  const [job, setJob] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [file, setFile] = useState(null);       // { name, text }
  const [reading, setReading] = useState(false);
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [showJd, setShowJd] = useState(false);

  useSeo({ title: job ? `Apply: ${job.title}` : 'Apply', description: job?.company ? `Apply to ${job.company}` : 'Apply for this job', noindex: true });

  useEffect(() => {
    applyAPI.get(id).then(setJob).catch(err => setLoadError(errorMessage(err, 'This job could not be loaded.')));
  }, [id]);

  async function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    if (f.size > 10 * 1024 * 1024) return setError('That file is over 10 MB.');
    const ext = f.name.toLowerCase().split('.').pop();
    if (!['pdf', 'docx'].includes(ext)) return setError('Upload your resume as a PDF or a Word (.docx) file.');
    setReading(true);
    try {
      const text = ext === 'pdf'
        ? await extractPdfText(f)
        : await extractDocxText(new Uint8Array(await f.arrayBuffer()));
      if (text.replace(/\s+/g, '').length < 75) {
        setError('No text could be read from that file. If it is a scanned image, save it as a text PDF and try again.');
        setFile(null);
      } else {
        setFile({ name: f.name, text: text.slice(0, 20000) });
      }
    } catch {
      setError('That file could not be read. Try saving it as a PDF.');
    } finally {
      setReading(false);
    }
    return undefined;
  }

  async function submit(e) {
    e.preventDefault();
    if (!file) return setError('Add your resume.');
    if (!consent) return setError('Tick the box to agree to your resume being screened for this job.');
    setSending(true);
    setError('');
    try {
      await applyAPI.send(id, { name, email, phone, text: file.text, fileName: file.name, consent: true, source });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err, 'Your application could not be sent. Try again in a minute.'));
    } finally {
      setSending(false);
    }
    return undefined;
  }

  return (
    <div className="min-h-screen bg-paper px-4 py-10">
      <div className="mx-auto w-full max-w-xl">
        <Logo className="mb-8" />

        {loadError && <Alert tone="error" title="This job could not be opened">{loadError}</Alert>}
        {!job && !loadError && <p className="text-sm text-ink-400">Loading…</p>}

        {job && (
          <div className="card space-y-5">
            <div>
              {job.company && <p className="text-xs font-medium uppercase tracking-eyebrow text-ink-400">{job.company}</p>}
              <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">{job.title}</h1>
              {job.location && <p className="mt-1 text-sm text-ink-500">{job.location}</p>}
              <button type="button" onClick={() => setShowJd(v => !v)} className="mt-2 text-sm text-cobalt-600 hover:underline">
                {showJd ? 'Hide the job description' : 'Read the job description'}
              </button>
              {showJd && <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-sm text-ink-700">{job.description}</p>}
            </div>

            {done ? (
              <div className="rounded-xl bg-pass-50 p-5 text-center">
                <CheckIcon className="mx-auto h-8 w-8 text-pass-600" />
                <p className="mt-2 font-semibold text-ink-900">Application sent</p>
                <p className="mt-1 text-sm text-ink-600">
                  {job.company || 'The recruiter'} will review it. If you are shortlisted you will get an email with the next step.
                </p>
              </div>
            ) : !job.open ? (
              <Alert tone="warn" title="Applications have closed">This job is no longer taking applications.</Alert>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-ink-700">Full name</span>
                  <input className="input w-full" value={name} onChange={e => setName(e.target.value)} required maxLength={120} autoComplete="name" />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-ink-700">Email</span>
                    <input className="input w-full" type="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={200} autoComplete="email" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-ink-700">Phone <span className="font-normal text-ink-400">(optional)</span></span>
                    <input className="input w-full" type="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={40} autoComplete="tel" />
                  </label>
                </div>
                <div>
                  <span className="mb-1 block text-sm font-medium text-ink-700">Resume</span>
                  <label className={`btn-secondary btn-sm cursor-pointer ${reading ? 'pointer-events-none opacity-50' : ''}`}>
                    <FileTextIcon className="mr-1.5" /> {reading ? 'Reading…' : file ? 'Choose a different file' : 'Choose your resume'}
                    <input type="file" accept=".pdf,.docx" className="hidden" onChange={pickFile} />
                  </label>
                  <p className="mt-1 text-xs text-ink-500">{file ? `✓ ${file.name}` : 'PDF or Word (.docx), up to 10 MB.'}</p>
                </div>
                <label className="flex items-start gap-2 text-sm text-ink-700">
                  <input type="checkbox" className="mt-1" checked={consent} onChange={e => setConsent(e.target.checked)} />
                  <span>
                    I agree that {job.company || 'this company'} may store my resume and have it screened, including by AI,
                    to assess my application for this job. I can ask for it to be deleted at any time through the{' '}
                    <Link to="/privacy/request" target="_blank" className="font-medium text-cobalt-700 hover:underline">request form</Link>.
                    See the <Link to="/privacy" target="_blank" className="font-medium text-cobalt-700 hover:underline">privacy notice</Link>.
                  </span>
                </label>
                {error && <p className="text-sm text-fail-600">{error}</p>}
                <Button type="submit" loading={sending} disabled={sending || reading} className="w-full">Send application</Button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
