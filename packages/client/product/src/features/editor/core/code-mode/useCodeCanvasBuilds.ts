import { useMemo, useSyncExternalStore } from 'react';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import {
  codeCanvasBuildsFor,
  emptyCodeCanvasBuilds,
  type CodeCanvasBuild,
} from './codeCanvasBuilds';

const noSubscription = () => () => {};

export function useCodeCanvasBuildOwner() {
  const service = useOptionalAgentSessionService();
  return service ? codeCanvasBuildsFor(service) : null;
}

function useCodeCanvasBuilds(enabled: boolean) {
  const serviceOwner = useCodeCanvasBuildOwner();
  const owner = enabled ? serviceOwner : null;
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscription,
    owner?.getSnapshot ?? emptyCodeCanvasBuilds,
  );
}

export function useCodeCanvasPageBuilds(
  documentKey: string,
  pageId: string | null,
) {
  const builds = useCodeCanvasBuilds(pageId !== null);
  return useMemo(() => {
    const result = new Map<string, CodeCanvasBuild>();
    for (const build of builds) {
      if (build.documentKey !== documentKey || build.pageId !== pageId)
        continue;
      for (const id of build.frameIds) result.set(id, build);
    }
    return result;
  }, [builds, documentKey, pageId]);
}
