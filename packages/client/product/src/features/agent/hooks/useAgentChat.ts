import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  AGENT_UNDO_FAILED_NOTICE,
  agentServerUndoNotice,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import { useAgentSessionService } from '../context/AgentSessionContext';
import type { AgentChatValue } from '../domain/agentChatView';
import { agentQueryKeys } from '../queries/queryKeys';
import { useAgentUndoableTurns } from '../queries/useAgentUndoableTurns';
import { useAgentChatCore, type UseAgentChatInput } from './useAgentChatCore';
import { useAgentTimeline } from './useAgentTimeline';

/** Complete chat behavior, with server-authoritative durable Undo. */
export function useAgentChat(input: UseAgentChatInput): AgentChatValue {
  const core = useAgentChatCore(input);
  const snapshot = useAgentTimeline(input.sessionId);
  const undoableTurnIds = useAgentUndoableTurns(input.sessionId, snapshot.timeline);
  const service = useAgentSessionService();
  const queryClient = useQueryClient();
  const pending = useRef(new Set<string>());
  const [undoNotice, setUndoNotice] = useState<{ sessionId: string; notice: AiNotice } | null>(null);

  const undoTurn = async (turnId: string): Promise<void> => {
    if (input.sessionId === null || pending.current.has(turnId) || !undoableTurnIds.has(turnId)) return;
    pending.current.add(turnId);
    setUndoNotice(null);
    try {
      const result = await service.undoTurn(turnId);
      if (result.result !== 'conflict') {
        queryClient.setQueriesData<readonly string[]>({ queryKey: agentQueryKeys.undoableTurns(input.sessionId) },
          (current) => current?.filter((id) => id !== turnId));
      }
      setUndoNotice({ sessionId: input.sessionId, notice: agentServerUndoNotice(result) });
      await queryClient.invalidateQueries({ queryKey: agentQueryKeys.undoableTurns(input.sessionId) });
    } catch {
      setUndoNotice({ sessionId: input.sessionId, notice: AGENT_UNDO_FAILED_NOTICE });
    } finally {
      pending.current.delete(turnId);
    }
  };

  return {
    state: { ...core.state, notices: undoNotice?.sessionId === input.sessionId
      ? [...core.state.notices, undoNotice.notice] : core.state.notices },
    actions: {
      ...core.actions,
      undoTurn,
      dismissNotice() { setUndoNotice(null); core.actions.dismissNotice(); },
    },
    meta: { ...core.meta, undoableTurnIds },
  };
}
