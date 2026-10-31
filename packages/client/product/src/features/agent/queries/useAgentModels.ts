import { useAgentDocumentKey } from '../hooks/useAgentDocumentKey';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * The models a new session may pin: Crystal (Vertex) and this device's CLIs, or — in a
 * local document — the on-device agent's. Identity changes clear the query client.
 */
export function useAgentModels() {
  const service = useOptionalAgentSessionService();
  const binding = useOptionalWorkspaceDocumentBinding();
  const localDocumentId =
    binding?.ref.origin.kind === 'local' ? binding.ref.workspaceId : undefined;
  const documentKey = useAgentDocumentKey(localDocumentId ?? '');
  return useQuery({
    enabled: service !== null,
    queryKey: agentQueryKeys.models(localDocumentId ? documentKey : undefined),
    queryFn: () => {
      if (!service) throw new ProductCapabilityUnavailableError();
      return service.listModels(localDocumentId);
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
