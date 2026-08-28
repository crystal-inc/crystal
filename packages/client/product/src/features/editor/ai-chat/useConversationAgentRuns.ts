import { useCallback, useRef, useState } from 'react';
import type { AgentRunEvent } from '@repo/api-contracts';
import {
  createAgentRunProjector,
  isAgentNodeTerminal,
} from '@/features/ai-agent/agentRunProjection';
import type {
  AgentRunProjection,
  LiveAgentRunState,
} from '@/features/ai-agent/agentRunState';
import { apiClient } from '@/shared/api/client';

export interface ConversationAgentRun {
  readonly state: LiveAgentRunState;
  stop(nodeId: string): Promise<boolean>;
  reset(): void;
}

interface AgentRunAccumulator {
  readonly projector: ReturnType<typeof createAgentRunProjector>;
  settledOutcome: 'completed' | 'failed' | 'interrupted' | null;
}

const IDLE_AGENT_RUN = { kind: 'idle' } as const;

/** Owns only the ephemeral native run projection and its capability-gated controls. */
export function useConversationAgentRuns() {
  const [states, setStates] = useState<
    Readonly<Record<string, LiveAgentRunState>>
  >({});
  const accumulators = useRef(new Map<string, AgentRunAccumulator>());

  const begin = useCallback((taskId: string) => {
    accumulators.current.delete(taskId);
    setStates((current) => ({
      ...current,
      [taskId]: { kind: 'running', projection: null },
    }));
  }, []);

  const observe = useCallback((taskId: string, event: AgentRunEvent) => {
    let accumulator = accumulators.current.get(taskId);
    if (!accumulator) {
      accumulator = {
        projector: createAgentRunProjector(),
        settledOutcome: null,
      };
      accumulators.current.set(taskId, accumulator);
    }
    const projection = accumulator.projector.apply(event);
    if (event.kind === 'run.terminal') {
      accumulator.settledOutcome ??= event.outcome;
    }
    const next: LiveAgentRunState =
      accumulator.settledOutcome !== null &&
      projection !== null &&
      accumulator.projector.isRecursivelyTerminal()
        ? {
            kind: 'terminal',
            outcome: accumulator.settledOutcome,
            projection,
          }
        : { kind: 'running', projection };
    setStates((current) => ({ ...current, [taskId]: next }));
  }, []);

  const fail = useCallback((taskId: string, message: string) => {
    setStates((current) => {
      const state = current[taskId];
      const projection: AgentRunProjection | null =
        state && state.kind !== 'idle' ? state.projection : null;
      return {
        ...current,
        [taskId]: { kind: 'failed', projection, message },
      };
    });
  }, []);

  const remove = useCallback((taskId: string) => {
    accumulators.current.delete(taskId);
    setStates((current) => {
      if (!(taskId in current)) return current;
      const next = { ...current };
      delete next[taskId];
      return next;
    });
  }, []);

  const stop = useCallback(
    async (taskId: string, nodeId: string) => {
      const state = states[taskId];
      if (state?.kind !== 'running' || state.projection === null) return false;
      const node = state.projection.nodes[nodeId];
      if (
        !node ||
        isAgentNodeTerminal(node.status) ||
        !node.capabilities.targetedStop
      ) {
        return false;
      }
      try {
        return await apiClient.ai.stopNode({
          runId: state.projection.runId,
          nodeId,
        });
      } catch {
        return false;
      }
    },
    [states],
  );

  const get = useCallback(
    (taskId: string): ConversationAgentRun => ({
      state: states[taskId] ?? IDLE_AGENT_RUN,
      stop: (nodeId) => stop(taskId, nodeId),
      reset: () => remove(taskId),
    }),
    [remove, states, stop],
  );

  const resetAll = useCallback(() => {
    accumulators.current.clear();
    setStates({});
  }, []);

  return { begin, observe, fail, remove, get, resetAll } as const;
}
