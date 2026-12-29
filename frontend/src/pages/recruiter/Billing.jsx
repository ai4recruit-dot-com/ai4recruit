import { useEffect, useState } from 'react';
import { salesHref } from '../../config/brand.js';
import AppShell from '../../components/recruiter/AppShell.jsx';
import { LicenceCard, LicenceFootnote, LicenceNotice } from '../../components/common/LicenceCard.jsx';
import { billingAPI, errorMessage } from '../../api.js';
import { useSeo } from '../../lib/seo.js';
import { Alert, Skeleton, MailIcon } from '../../components/ui/index.jsx';

/*
 * Licence.
 *
 * AI4RECRUIT is licensed per company, a year at a time, and arranged directly
 * with our team. This page answers one question: is our licence running, and
 * from when to when. When a licence or trial ends the account is read-only,
 * never locked or emptied, and the page says so plainly.
 */

export default function Billing() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useSeo({ title: 'Licence', description: 'Your licence and when it runs.', noindex: true });

  useEffect(() => {
    let cancelled = false;
    billingAPI.getLicence()
      .then((d) => { if (!cancelled) setData(d); })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load your licence.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  return (
    <AppShell
      title="Licence"
      description="When your licence runs"
      actions={<a href={salesHref} className="btn-secondary btn-sm"><MailIcon /> Contact us</a>}
    >
      {error && <Alert tone="error" className="mb-6">{error}</Alert>}

      {loading ? (
        <Skeleton className="h-48 rounded-card" />
      ) : data && (
        <div className="max-w-2xl space-y-6">
          <LicenceNotice licence={data.licence} />
          <LicenceCard data={data} />
          <LicenceFootnote />
        </div>
      )}
    </AppShell>
  );
}
