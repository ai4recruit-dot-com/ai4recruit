// The licence, how to install a new one, and which version of the code runs here.

import AdminPanel, { useLoad } from '../../components/admin/AdminPanel.jsx';
import LicenceCard, { LicenceFootnote } from '../../components/common/LicenceCard.jsx';
import { adminAPI } from '../../lib/admin.js';
import { licenceStatus } from '../../lib/licence.js';
import { Alert, Badge, Card, CardHeader, Skeleton } from '../../components/ui/index.jsx';

const RENEW = [
  'You get a small text file with two lines: LICENCE_KEY and LICENCE_TOKEN.',
  'Replace both lines in backend/.env, or in the Environment settings of your hosting.',
  'Restart the API. The new dates appear on this page. The code stays the same.',
];

function CodeCard({ code }) {
  const { version, original, changed, changedCount } = code;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <CardHeader
          title="Code"
          description={version ? `Version ${version}` : 'The version is not known: code-version.json is missing.'}
        />
        <Badge tone={original ? 'green' : 'yellow'}>
          {original ? 'Original' : changedCount === 1 ? '1 file changed' : `${changedCount} files changed`}
        </Badge>
      </div>
      <p className="mt-4 text-sm text-ink-600 text-pretty">
        {original
          ? 'The code is as it was supplied. New versions are supplied for the original code only.'
          : 'The code was changed after it was supplied. Your licence goes on as before, but new versions are supplied for the original code only.'}
      </p>
      {!original && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-cobalt-700">Show the files</summary>
          <ul className="mt-2 space-y-1 font-mono text-xs text-ink-600">
            {changed.map(f => <li key={f}>{f}</li>)}
            {changedCount > changed.length && <li>and {changedCount - changed.length} more</li>}
          </ul>
        </details>
      )}
    </Card>
  );
}

export default function AdminLicence() {
  const { data, error, loading } = useLoad(adminAPI.licence);
  return (
    <AdminPanel title="Licence" description="When your licence runs, and how to renew it">
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && <Skeleton className="h-48 max-w-2xl" />}
      {!loading && data && (
        <div className="max-w-2xl space-y-6">
          <LicenceCard licence={licenceStatus(data.licence)} />
          <Card>
            <CardHeader title="Install a new licence" />
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink-600">
              {RENEW.map(step => <li key={step}>{step}</li>)}
            </ol>
          </Card>
          <CodeCard code={data.code} />
          <LicenceFootnote />
        </div>
      )}
    </AdminPanel>
  );
}
