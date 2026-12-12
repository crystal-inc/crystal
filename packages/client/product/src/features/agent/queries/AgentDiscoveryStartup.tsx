import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { useQueryClient, type QueryFilters } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost, type LocalAiHost } from '@/platform';
import { useAuthServices } from '@/features/auth/core/authServices';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';

/** Native download/account adoption starts in Rust; warm the session catalogue
 * before a route needs it and refresh after verified tools become available. */
export function AgentDiscoveryStartup() {
  const host = getClientHost().localAi;
  return host ? <StartupQuery host={host} /> : null;
}

function StartupQuery({ host }: { host: LocalAiHost }) {
  const defaultClient = useQueryClient();
  const service = useOptionalAgentSessionService();
  const client = service?.queries.client ?? defaultClient;
  const { session } = useAuthServices();
  useAgentModels();
  useMountEffect(() => {
    if (!host.onProviderToolsReady) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    const changed = async () => {
      const snapshot = session.getSnapshot();
      if (stopped || snapshot.status !== 'authenticated') return;
      const filters = {
        queryKey: agentQueryKeys.allModels(),
        exact: false,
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
  return null;
}
