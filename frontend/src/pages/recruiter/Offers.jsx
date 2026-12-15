import { useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../../components/recruiter/AppShell.jsx';
import OfferLogoNote from '../../components/recruiter/OfferLogoNote.jsx';
import { offerAPI, candidateOfferAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import {
  Card, Badge, Button, EmptyState, LoadingScreen, Alert, Tabs, Pagination,
  CopyIcon, FileTextIcon,
} from '../../components/ui/index.jsx';
import { usePagedList } from '../../lib/usePagedList.js';
import { publicLink } from '../../lib/seo.js';

// offerAPI.list() already existed on the backend with nothing rendering it, so
// offers were write-only: you could send one and never see it again.

const STATUS = {
  sent: { tone: 'yellow', label: 'Awaiting signature' },
  signed: { tone: 'green', label: 'Signed' },
  declined: { tone: 'red', label: 'Declined' },
};

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function OfferRow({ offer }) {
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);
  const status = STATUS[offer.status] || STATUS.sent;
  const link = publicLink(`/offer/${offer.id}`);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Offer link copied.');
    } catch {
      toast.error('Could not copy. Select the link and copy manually.');
    }
  }

  async function download() {
    setDownloading(true);
    try {
      await candidateOfferAPI.download(offer.id, offer.candidateName);
    } catch (err) {
      toast.error(errorMessage(err, 'That offer letter could not be generated.'));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 border-b border-ink-100 px-5 py-4 last:border-b-0 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-ink-900">{offer.candidateName}</p>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <p className="mt-0.5 truncate text-sm text-ink-500">{offer.candidateEmail}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-2xs text-ink-400">
          <span>{offer.position}</span>
          {offer.salary && <span>· {offer.salary}</span>}
          <span>· sent {formatDate(offer.createdAt)}</span>
          {offer.signature?.signedAt && <span>· signed {formatDate(offer.signature.signedAt)}</span>}
        </p>
      </div>

      <div className="flex flex-shrink-0 items-center gap-2">
        <Button variant="secondary" size="sm" onClick={copyLink}><CopyIcon /> Copy link</Button>
        <Button variant="secondary" size="sm" loading={downloading} onClick={download}>
          <FileTextIcon /> PDF
        </Button>
      </div>
    </div>
  );
}

export default function Offers() {
  const [tab, setTab] = useState('all');
  // One page of one tab from the API, with every tab's count alongside.
  const list = usePagedList(
    p => offerAPI.list({ ...p, status: tab === 'all' ? undefined : tab }),
    { deps: [tab] },
  );
  // The tab counts arrive with each page; before the first one there are none.
  const counts = list.counts || null;
  const loading = list.loading && !counts && !list.error;
  const error = list.error;
  const visible = list.items;
  const switchTab = (next) => { setTab(next); list.setPage(1); };

  return (
    <AppShell title="Offer Letters" description="Offer letters you have sent, and where each one stands">
      {error && <Alert tone="error" className="mb-6">{error}</Alert>}

      {loading ? (
        <LoadingScreen label="Loading offers" />
      ) : !counts || counts.all === 0 ? (
        <EmptyState
          title="No offer letters sent yet"
          description="Offer letters are sent from a completed candidate in the pipeline, so the score and the offer stay linked."
          action={<Link to="/recruiter" className="btn-primary">Go to assessments</Link>}
        />
      ) : (
        <>
          <OfferLogoNote className="mb-5" />
          <Tabs
            className="mb-5"
            value={tab}
            onChange={switchTab}
            tabs={[
              { value: 'all', label: 'All', count: counts.all },
              { value: 'sent', label: 'Awaiting', count: counts.sent },
              { value: 'signed', label: 'Signed', count: counts.signed },
              { value: 'declined', label: 'Declined', count: counts.declined },
            ]}
          />

          {(list.total > 10 || list.query) && (
            <input
              type="search"
              value={list.query}
              onChange={e => list.setQuery(e.target.value)}
              placeholder="Search name, email or position"
              aria-label="Search offers"
              className="input mb-4 h-9 max-w-xs py-1.5 text-sm"
            />
          )}
          {!list.loading && visible.length === 0 ? (
            list.searching ? (
              <p className="py-6 text-center text-sm text-ink-400">No offer matches “{list.query.trim()}”.</p>
            ) : (
              <EmptyState
                title="Nothing in this view"
                description="No offers currently have that status."
                action={<Button variant="secondary" onClick={() => switchTab('all')}>Show all offers</Button>}
              />
            )
          ) : (
            <>
              <Card padded={false} className={list.loading ? 'opacity-60 transition-opacity' : ''}>
                {visible.map(offer => <OfferRow key={offer.id} offer={offer} />)}
              </Card>
              <Pagination
                className="mt-4"
                page={list.page}
                pages={list.pages}
                total={list.total}
                pageSize={list.pageSize}
                onPage={list.setPage}
                onPageSize={list.setPageSize}
                disabled={list.loading}
              />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
