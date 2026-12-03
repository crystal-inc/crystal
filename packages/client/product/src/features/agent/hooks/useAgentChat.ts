import { forgetAgentTurn } from '@/features/editor/core/workspace/agentTurnHistory';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useRef, useState } from 'react';
import {
  AGENT_FRAME_GONE_NOTICE,
  AGENT_UNDO_FAILED_NOTICE,
  agentServerUndoNotice,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { selectAndFrameNodes } from '@/features/editor/core/operations/viewport/selectAndFrameNodes';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useAgentSessionService } from '../context/AgentSessionContext';
import type { AgentChatValue } from '../domain/agentChatView';
import { useAgentQueryCache } from '../queries/useAgentQueryCache';
import { useAgentUndoableTurns } from '../queries/useAgentUndoableTurns';
import { useAgentChatCore, type UseAgentChatInput } from './useAgentChatCore';
import { useAgentTimeline } from './useAgentTimeline';

/** Complete chat behavior, with server-authoritative durable Undo. */
export function useAgentChat(input: UseAgentChatInput): AgentChatValue {
  const core = useAgentChatCore(input);
  const snapshot = useAgentTimeline(input.sessionId);
  const undoableTurnIds = useAgentUndoableTurns(
    input.sessionId,
    snapshot.timeline,
  );
  const service = useAgentSessionService();
  const queryCache = useAgentQueryCache();
  const doc = useWorkspaceDoc();
  const canvas = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  const pending = useRef(new Set<string>());
  const [actionNotice, setActionNotice] = useState<{
    sessionId: string;
    notice: AiNotice;
  } | null>(null);

  const undoTurn = async (turnId: string): Promise<void> => {
    if (
      input.sessionId === null ||
      pending.current.has(turnId) ||
      !undoableTurnIds.has(turnId)
    )
      return;
    pending.current.add(turnId);
    setActionNotice(null);
    try {
      const result = await service.undoTurn(turnId);
      if (result.result !== 'conflict') {
        queryCache.removeUndoableTurn(input.sessionId, turnId);
        // The turn's own Cmd+Z step is taken back with it.
        forgetAgentTurn(doc, turnId);
      }
      setActionNotice({
        sessionId: input.sessionId,
        notice: agentServerUndoNotice(result),
      });
      await queryCache.refreshUndoableTurns(input.sessionId);
    } catch {
      setActionNotice({
        sessionId: input.sessionId,
        notice: AGENT_UNDO_FAILED_NOTICE,
      });
    } finally {
      pending.current.delete(turnId);
    }
  };

  const zoomToFrame = (frameId: string): void => {
    if (canvas && !canvas.binding.isCurrent()) return;
    if (!zoomToNodes(doc, [frameId], ports, canvas)) {
      if (input.sessionId !== null)
        setActionNotice({
          sessionId: input.sessionId,
          notice: AGENT_FRAME_GONE_NOTICE,
        });
      return;
    }
    setActionNotice(null);
  };

  // Changed layers are selected and framed together, on whichever page holds them.
  const selectLayers = (ids: readonly string[]): void => {
    if (canvas && !canvas.binding.isCurrent()) return;
    selectAndFrameNodes(doc, ids, ports, canvas);
  };

  return {
    state: {
      ...core.state,
      notices:
        actionNotice?.sessionId === input.sessionId
          ? [...core.state.notices, actionNotice.notice]
          : core.state.notices,
    },
    actions: {
      ...core.actions,
      undoTurn,
      zoomToFrame,
      selectLayers,
      dismissNotice() {
        setActionNotice(null);
        core.actions.dismissNotice();
      },
    },
    meta: { ...core.meta, undoableTurnIds },
  };
}
