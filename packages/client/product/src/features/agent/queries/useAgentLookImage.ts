import { useAgentDocumentKey } from '../hooks/useAgentDocumentKey';
import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** A `look` render as a data URL. Content-addressed, so it never goes stale. */
export function useAgentLookImage(sessionId: string | null, assetRef: string) {
  const documentKey = useAgentDocumentKey();
  const service = useAgentSessionService();
  const revision = useSyncExternalStore(
    service.timelines.subscribeRevision,
    () => service.timelines.getRevision(sessionId ?? ''),
    () => service.timelines.getRevision(sessionId ?? ''),
  );
  return useQuery({
    queryKey: [
      ...agentQueryKeys.lookImage(sessionId ?? '', assetRef),
      documentKey,
      revision,
    ],
    queryFn: () => service.readLookImage({ sessionId: sessionId!, assetRef }),
    enabled: sessionId !== null,
    staleTime: Infinity,
    select: (image) => `data:${image.mediaType};base64,${image.base64}`,
  });
}
