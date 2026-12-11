import {
  AGENT_MAX_SELECTED_IDS,
  type AgentEditorContext,
} from '@repo/api-contracts';
import { useCallback } from 'react';
import { usePages, useSelectedIds } from '@/features/editor/core/hooks';

/** Capture where the user is in the editor at send time, independently of the chat session. */
export function useAgentEditorContext(): () => AgentEditorContext {
  const { activePageId } = usePages();
  const selectedIds = useSelectedIds();
  return useCallback(
    () => ({
      pageId: activePageId ?? null,
      selectedIds: [...selectedIds].slice(0, AGENT_MAX_SELECTED_IDS),
    }),
    [activePageId, selectedIds],
  );
}
