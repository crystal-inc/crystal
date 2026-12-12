import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { AcpAgentId, AgentId } from '@repo/api-contracts';
import { getClientHost } from '@/platform';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';
import { isAcpAgentId, reconnectMethod } from '../../../domain/deviceAgents';

export type ReconnectOutcome =
  'connected' | 'not-signed-in' | 'cancelled' | 'failed' | 'needs-api-key';

/** Signs a device agent in again by repeating its last sign-in; one attempt at a time. */
export function useReconnectAgent() {
  const catalog = useAgentCatalog();
  const service = useOptionalAgentSessionService();
  const queryClient = useQueryClient(service?.queries.client);
  const [pendingAgentId, setPendingAgentId] = useState<AgentId | null>(null);
  const active = useRef<AbortController | null>(null);
  // Checks run when the picker opens: one per agent, never beside a sign-in of that agent.
  const rechecks = useRef(new Map<AcpAgentId, AbortController>());
  const activeAgentId = useRef<AgentId | null>(null);

  /** A sign-in changed what the device can run: ask for models and catalog again. */
  const refresh = () => {
    void invalidateQueriesIncludingInFlight(
      queryClient,
      agentQueryKeys.allModels(),
    );
    void invalidateQueriesIncludingInFlight(
      queryClient,
      agentQueryKeys.catalog(),
    );
  };

  const cancel = () => {
    active.current?.abort();
  };
  useMountEffect(() => () => {
    active.current?.abort();
    active.current = null;
    for (const controller of rechecks.current.values()) controller.abort();
  });

  /**
   * Checks an ACP agent again, for a user who signed in in a terminal. Never prompts. Skipped
   * while that agent is being checked or signed in. Models and catalog refresh only when the
   * check connected it.
   */
  const recheck = async (agentId: AcpAgentId): Promise<void> => {
    const connectAgent = getClientHost().localAi?.connectAgent;
    if (
      !connectAgent ||
      rechecks.current.has(agentId) ||
      activeAgentId.current === agentId
    )
      return;
    const controller = new AbortController();
    rechecks.current.set(agentId, controller);
    let connected = false;
    try {
      connected =
        (await connectAgent(agentId, undefined, controller.signal)).phase ===
        'connected';
    } catch {
      // A check that fails leaves the agent as it was.
    } finally {
      rechecks.current.delete(agentId);
    }
    if (connected && !controller.signal.aborted) refresh();
  };

  const reconnect = async (agentId: AgentId): Promise<ReconnectOutcome> => {
    const method = reconnectMethod(
      agentId,
      catalog.data?.agents.find((entry) => entry.id === agentId),
    );
    if (method.kind === 'needs-api-key') return 'needs-api-key';
    active.current?.abort();
    // A running check of this agent would race the sign-in: the sign-in wins.
    if (isAcpAgentId(agentId)) rechecks.current.get(agentId)?.abort();
    const controller = new AbortController();
    active.current = controller;
    activeAgentId.current = agentId;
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
        activeAgentId.current = null;
        setPendingAgentId(null);
      }
    }
    if (signal.aborted && outcome !== 'connected') outcome = 'cancelled';
    if (outcome !== 'cancelled') refresh();
    return outcome;
  };

  /** The catalog entry of an agent, as of the last answer. */
  const entryOf = (agentId: AgentId) =>
    catalog.data?.agents.find((entry) => entry.id === agentId);

  return { reconnect, recheck, cancel, refresh, pendingAgentId, entryOf };
}
