import { useEffect, useRef, useState } from 'react';
import { brandingAPI, errorMessage } from '../../api.js';
import { prepareLogo } from '../../lib/logoImage.js';
import { useToast } from '../../lib/toast.jsx';
import { Card, CardHeader, Button, Alert, Spinner, TrashIcon } from '../ui/index.jsx';

// Settings -> Company branding. The logo appears on offer letters (the
// candidate's page, the PDF and the offer email) and nowhere else.
//
// A chosen file is resized first and shown as a preview; nothing is uploaded
// until the recruiter saves, so they see exactly what candidates will see.

const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function CompanyBranding() {
  const toast = useToast();
  const inputRef = useRef(null);

  const [current, setCurrent] = useState(null);   // the saved logo, or null
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [pending, setPending] = useState(null);   // resized but not saved: { blob, width, height, previewUrl }
  const [busy, setBusy] = useState('');           // '' | 'preparing' | 'saving' | 'removing'
  const [error, setError] = useState('');

  useEffect(() => {
    brandingAPI.get()
      .then(data => setCurrent(data.logo))
      .catch(err => setLoadError(errorMessage(err, 'Your logo could not be loaded.')))
      .finally(() => setLoading(false));
  }, []);

  // Links from the offer flow point at #branding; the router does not scroll to it.
  useEffect(() => {
    if (!loading && window.location.hash === '#branding') {
      document.getElementById('branding')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading]);

  // The preview is an object URL, released when replaced or on leaving the page.
  useEffect(() => () => {
    if (pending?.previewUrl) URL.revokeObjectURL(pending.previewUrl);
  }, [pending]);

  function choose() {
    setError('');
    inputRef.current?.click();
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    // Cleared so that choosing the same file again still fires a change.
    e.target.value = '';
    if (!file) return;

    setBusy('preparing');
    setError('');
    try {
      setPending(await prepareLogo(file));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function save() {
    if (!pending) return;
    setBusy('saving');
    setError('');
    try {
      const data = await brandingAPI.uploadLogo(pending.blob);
      setCurrent(data.logo);
      setPending(null);
      toast.success('Logo saved. It now appears on your offer letters.');
    } catch (err) {
      setError(errorMessage(err, 'Your logo could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  async function remove() {
    setBusy('removing');
    setError('');
    try {
      await brandingAPI.removeLogo();
      setCurrent(null);
      toast.success('Logo removed. Offer letters show your company name only.');
    } catch (err) {
      setError(errorMessage(err, 'Your logo could not be removed.'));
    } finally {
      setBusy('');
    }
  }

  const shownSrc = pending?.previewUrl || current?.dataUrl || null;

  return (
    <Card id="branding">
      <CardHeader
        title="Company branding"
        description="Your logo on offer letters: the candidate's offer page, the PDF and the offer email. Optional - without one, letters show your company name only."
      />

      <div className="mt-5 space-y-3">
        {loading ? (
          <div className="flex h-28 items-center justify-center"><Spinner size="sm" /></div>
        ) : loadError ? (
          <Alert tone="error">{loadError}</Alert>
        ) : (
          <>
            {/* White, because that is the paper the logo is printed on. */}
            <div className="flex min-h-[7rem] items-center justify-center rounded-lg border border-dashed border-ink-200 bg-white p-4">
              {shownSrc ? (
                <img src={shownSrc} alt="Company logo" className="block max-h-20 max-w-full object-contain" />
              ) : (
                <p className="text-sm text-ink-400">No logo yet</p>
              )}
            </div>

            {pending ? (
              <p className="text-xs text-ink-500">
                Preview: {pending.width} × {pending.height} px, {kb(pending.blob.size)}. Not saved yet.
              </p>
            ) : current ? (
              <p className="text-xs text-ink-400">
                {current.width} × {current.height} px, {kb(current.bytes)}
                {current.updatedAt ? ` · updated ${new Date(current.updatedAt).toLocaleDateString()}` : ''}
              </p>
            ) : null}

            {error && <p className="field-error" role="alert">{error}</p>}

            <div className="flex flex-wrap items-center gap-2">
              {pending ? (
                <>
                  <Button onClick={save} loading={busy === 'saving'}>Save logo</Button>
                  <Button variant="secondary" onClick={() => setPending(null)} disabled={busy === 'saving'}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant={current ? 'secondary' : 'primary'}
                    onClick={choose}
                    loading={busy === 'preparing'}
                    disabled={!!busy}
                  >
                    {current ? 'Replace logo' : 'Upload logo'}
                  </Button>
                  {current && (
                    <Button variant="ghost" onClick={remove} loading={busy === 'removing'} disabled={!!busy}>
                      <TrashIcon /> Remove
                    </Button>
                  )}
                </>
              )}
            </div>

            <p className="hint text-pretty">
              PNG or JPEG. Resized in your browser to fit 600 × 200 px and kept under 300 KB; a transparent
              PNG keeps its transparency. Changes apply to every offer letter, including ones already sent.
            </p>

            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={onFile}
            />
          </>
        )}
      </div>
    </Card>
  );
}
