import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from '../queries/queryKeys';

export function useConnectUserMcp() {
  const service = useOptionalAgentSessionService();
  const client = useQueryClient(service?.queries.client);
  const active = useRef<AbortController | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  useMountEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  });

  async function connect(serverId: string): Promise<void> {
    const host = getClientHost().localAi;
    if (!host?.connectUserMcp) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPendingId(serverId);
    try {
      await host.connectUserMcp(serverId, controller.signal);
    } catch {
      // Refresh the server state after a failed attempt as well.
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPendingId(null);
        void invalidateQueriesIncludingInFlight(
          client,
          agentQueryKeys.userMcpServers(),
        );
      }
    }
  }

  return { connect, pendingId };
}
