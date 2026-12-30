import AppShell from '../../components/recruiter/AppShell.jsx';
import LicenceCard, { LicenceFootnote } from '../../components/common/LicenceCard.jsx';
import { useLicence } from '../../lib/licence.js';

export default function Licence() {
  const licence = useLicence();
  return (
    <AppShell title="Licence" description="When the licence of this site runs">
      <div className="max-w-2xl space-y-6">
        <LicenceCard licence={licence} />
        <LicenceFootnote />
      </div>
    </AppShell>
  );
}
