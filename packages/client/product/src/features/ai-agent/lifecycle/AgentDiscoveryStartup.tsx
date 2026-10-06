import { getClientHost, type LocalAiHost } from '@/platform';
import { useConversationService } from '@/features/conversations/context/ConversationContext';
import { useAgentModelDiscoveryStartup } from '../queries/useAgentModelDiscoveryStartup';

/** Native download/account adoption starts in Rust; warm the session catalogue
 * before a route needs it and refresh after verified tools become available. */
export function AgentDiscoveryStartup() {
  const { aiExecution } = useConversationService();
  const host = getClientHost().localAi;
  return host && aiExecution ? <StartupQuery host={host} /> : null;
}

function StartupQuery({ host }: { host: LocalAiHost }) {
  useAgentModelDiscoveryStartup(host);
  return null;
}
