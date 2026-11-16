import { useSyncExternalStore } from 'react';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { codeCanvasBuildsFor, emptyCodeCanvasBuilds } from './codeCanvasBuilds';

const noSubscription = () => () => {};

export function useCodeCanvasBuildOwner() {
  const service = useOptionalAgentSessionService();
  return service ? codeCanvasBuildsFor(service) : null;
}

export function useCodeCanvasBuilds() {
  const owner = useCodeCanvasBuildOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscription,
    owner?.getSnapshot ?? emptyCodeCanvasBuilds,
  );
}
