import ClientAdminShell from '../../components/clientAdmin/ClientAdminShell.jsx';
import AiUsagePanel, { RefreshButton, useAiUsage } from '../../components/ai/AiUsagePanel.jsx';
import { clientAdminAPI } from '../../lib/clientAdmin.js';

/** The same page the super admin has, about this client's own AI keys only. */
export default function ClientAdminAI() {
  const usage = useAiUsage(clientAdminAPI.ai.usage, clientAdminAPI.ai.update);
  return (
    <ClientAdminShell
      title="AI usage"
      description="What each AI provider has used, and roughly how much balance is left"
      actions={<RefreshButton onClick={usage.reload} />}
    >
      <AiUsagePanel usage={usage} keys={clientAdminAPI.ai} />
    </ClientAdminShell>
  );
}
