import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import type { AgentFileReference } from '../application/resolveLocalAgentFile';
export type { AgentFileReference } from '../application/resolveLocalAgentFile';

/** Live metadata only. The platform grants access; the renderer never reads file contents. */
export function useAgentLocalFile(
  workspaceId: string,
  reference: AgentFileReference,
) {
  const service = useAgentSessionService();
  return useQuery({
    queryKey: [
      'agent-local-file',
      workspaceId,
      reference.deviceId ?? '',
      reference.path,
    ],
    queryFn: () =>
      service.readLocalFile({ documentId: workspaceId, reference }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}
