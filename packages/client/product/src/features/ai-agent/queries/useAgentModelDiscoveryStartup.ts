import { useQueryClient, type QueryFilters } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { LocalAiHost } from '@/platform';
import { useAuthServices } from '@/features/auth/core/authServices';
import {
  agentModelsQueryKey,
  useAvailableAgentModels,
} from './useAvailableAgentModels';

/** Warms and refreshes the session catalogue after verified tools are ready. */
export function useAgentModelDiscoveryStartup(host: LocalAiHost) {
  const client = useQueryClient();
  const { session } = useAuthServices();
  useAvailableAgentModels({ refresh: false });
  useMountEffect(() => {
    if (!host.onProviderToolsReady) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    const changed = async () => {
      const snapshot = session.getSnapshot();
      if (stopped || snapshot.status !== 'authenticated') return;
      const filters = {
        queryKey: agentModelsQueryKey(snapshot.principal),
        exact: true,
        type: 'active',
      } satisfies QueryFilters;
      const refresh = () =>
        client.refetchQueries(filters, { cancelRefetch: false });
      try {
        // An in-flight probe may have captured the previous binary. Let it
        // settle, then probe the newly verified selection without clearing UI.
        if (client.isFetching(filters)) await refresh();
        const current = session.getSnapshot();
        if (
          !stopped &&
          current.status === 'authenticated' &&
          current.principal.userId === snapshot.principal.userId &&
          current.principal.sessionId === snapshot.principal.sessionId
        )
          await refresh();
      } catch (error: unknown) {
        if (!stopped)
          console.warn('[agents] readiness refresh unavailable', error);
      }
    };
    void host
      .onProviderToolsReady(() => {
        void changed();
      })
      .then((stop) => {
        if (stopped) stop();
        else unlisten = stop;
      })
      .catch((error: unknown) => {
        if (!stopped)
          console.warn('[agents] readiness subscription unavailable', error);
      });
    return () => {
      stopped = true;
      unlisten?.();
    };
  });
}
