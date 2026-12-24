import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useState } from 'react';
import { AGENT_FRAME_GONE_NOTICE } from '@/features/ai-agent/domain/aiNotices';
import { selectAndFrameNodes } from '@/features/editor/core/operations/viewport/selectAndFrameNodes';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AgentChatValue } from '../domain/agentChatView';
import { useAgentChatCore, type UseAgentChatInput } from './useAgentChatCore';
import { useRevealAgentFrame } from './useRevealAgentFrame';

/** Connect chat navigation to the current editor canvas. */
export function useAgentChat(input: UseAgentChatInput): AgentChatValue {
  const core = useAgentChatCore(input);
  const doc = useWorkspaceDoc();
  const canvas = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  const revealFrame = useRevealAgentFrame();
  const [missingFrameSessionId, setMissingFrameSessionId] = useState<
    string | null
  >(null);

  const zoomToFrame = (frameId: string): void => {
    setMissingFrameSessionId(revealFrame(frameId) ? null : input.sessionId);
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
        missingFrameSessionId !== null &&
        missingFrameSessionId === input.sessionId
          ? [...core.state.notices, AGENT_FRAME_GONE_NOTICE]
          : core.state.notices,
    },
    actions: {
      ...core.actions,
      zoomToFrame,
      selectLayers,
      dismissNotice() {
        setMissingFrameSessionId(null);
        core.actions.dismissNotice();
      },
    },
    meta: core.meta,
  };
}
