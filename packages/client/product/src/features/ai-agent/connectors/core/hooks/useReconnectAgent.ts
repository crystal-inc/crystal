import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { AgentId } from '@repo/api-contracts';
import { getClientHost } from '@/platform';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';
import { reconnectMethod } from '../../../domain/deviceAgents';

export type ReconnectOutcome =
  'connected' | 'not-signed-in' | 'cancelled' | 'failed' | 'needs-api-key';

/** Signs a device agent in again by repeating its last sign-in; one attempt at a time. */
export function useReconnectAgent() {
  const catalog = useAgentCatalog();
  const service = useOptionalAgentSessionService();
  const queryClient = useQueryClient(service?.queries.client);
  const [pendingAgentId, setPendingAgentId] = useState<AgentId | null>(null);
  const active = useRef<AbortController | null>(null);

  const cancel = () => {
    active.current?.abort();
  };
  useMountEffect(() => () => {
    active.current?.abort();
    active.current = null;
  });

  const reconnect = async (agentId: AgentId): Promise<ReconnectOutcome> => {
    const method = reconnectMethod(
      agentId,
      catalog.data?.agents.find((entry) => entry.id === agentId),
    );
    if (method.kind === 'needs-api-key') return 'needs-api-key';
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPendingAgentId(agentId);
    const { signal } = controller;
    const localAi = getClientHost().localAi;
    let outcome: ReconnectOutcome;
    try {
      if (method.kind === 'native') {
        const result = await localAi?.connectProvider?.(
          method.provider,
          { action: 'start', method: 'subscription' },
          signal,
        );
        outcome =
          result?.phase === 'connected'
            ? 'connected'
            : result?.phase === 'cancelled'
              ? 'cancelled'
              : 'failed';
      } else {
        const result = await localAi?.connectAgent?.(
          method.agentId,
          method.methodId,
          signal,
        );
        outcome =
          result?.phase === 'connected' ||
          result?.phase === 'not-signed-in' ||
          result?.phase === 'cancelled'
            ? result.phase
            : 'failed';
      }
    } catch (cause) {
      // The attempt's own abort can surface as a raw AbortError instead of AUTH_CANCELLED.
      outcome =
        signal.aborted || String(cause).includes('AUTH_CANCELLED')
          ? 'cancelled'
          : 'failed';
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPendingAgentId(null);
      }
    }
    if (signal.aborted && outcome !== 'connected') outcome = 'cancelled';
    if (outcome !== 'cancelled') {
      void invalidateQueriesIncludingInFlight(queryClient, ['agent', 'models']);
      void invalidateQueriesIncludingInFlight(
        queryClient,
        agentQueryKeys.catalog(),
      );
    }
    return outcome;
  };

  return { reconnect, cancel, pendingAgentId };
}
