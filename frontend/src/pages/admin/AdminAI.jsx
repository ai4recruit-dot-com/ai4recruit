import AdminShell from '../../components/admin/AdminShell.jsx';
import AiUsagePanel, { RefreshButton, useAiUsage } from '../../components/ai/AiUsagePanel.jsx';
import { adminAPI } from '../../api.js';

/** Our own AI keys, from the server's environment. */
export default function AdminAI() {
  const usage = useAiUsage(adminAPI.aiUsage, adminAPI.updateAi);
  return (
    <AdminShell
      title="AI usage"
      description="What each AI provider has used, and roughly how much balance is left"
      actions={<RefreshButton onClick={usage.reload} />}
    >
      <AiUsagePanel usage={usage} />
    </AdminShell>
  );
}
