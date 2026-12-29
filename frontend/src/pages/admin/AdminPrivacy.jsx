import AdminShell from '../../components/admin/AdminShell.jsx';
import PrivacyDesk from '../../components/privacy/PrivacyDesk.jsx';
import { adminAPI } from '../../api.js';

const desk = {
  list: adminAPI.privacyRequests,
  get: adminAPI.privacyRequest,
  update: adminAPI.updatePrivacyRequest,
  erase: adminAPI.erasePrivacyData,
  sendSummary: adminAPI.sendPrivacySummary,
};

/** Requests made on our own site. One made on a client's domain is answered in that client's panel. */
export default function AdminPrivacy() {
  return (
    <AdminShell
      title="Privacy requests"
      description="Made on this site, due within 90 days. Requests made on a client's domain are in that client's admin panel."
    >
      <PrivacyDesk api={desk} />
    </AdminShell>
  );
}
