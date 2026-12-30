// Personal data requests: summaries, corrections, erasure, consent withdrawal
// and complaints. The DPDP Act gives 90 days to answer each one.

import AdminPanel from '../../components/admin/AdminPanel.jsx';
import PrivacyDesk from '../../components/privacy/PrivacyDesk.jsx';
import { adminAPI } from '../../lib/admin.js';

export default function AdminPrivacy() {
  return (
    <AdminPanel title="Privacy requests" description="Personal data requests made on this site, due within 90 days">
      <PrivacyDesk
        api={adminAPI.privacy}
        emptyText="When someone asks to see, correct or erase their data on this site, it appears here."
      />
    </AdminPanel>
  );
}
