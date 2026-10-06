import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** A `look` render as a data URL. Content-addressed, so it never goes stale. */
export function useAgentLookImage(sessionId: string | null, assetRef: string) {
  const service = useAgentSessionService();
  return useQuery({
    queryKey: agentQueryKeys.lookImage(sessionId ?? '', assetRef),
    queryFn: () => service.readLookImage({ sessionId: sessionId!, assetRef }),
    enabled: sessionId !== null,
    staleTime: Infinity,
    select: (image) => `data:${image.mediaType};base64,${image.base64}`,
  });
}
