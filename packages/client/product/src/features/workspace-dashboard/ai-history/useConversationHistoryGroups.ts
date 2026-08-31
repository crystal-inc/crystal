import { useMemo } from 'react';
import type { TeamId, WorkspaceId } from '@repo/workspace';
import { useConversations } from '@/features/conversations';
import { useWorkspaceGroups } from '@/features/workspace-catalog';
import type { AiHistoryProjectGroup } from './types';

export function useConversationHistoryGroups(teamId: TeamId) {
  const conversations = useConversations();
  const hasConversations = (conversations.data?.length ?? 0) > 0;
  const catalogueGroups = useWorkspaceGroups(teamId, hasConversations);

  const data = useMemo((): AiHistoryProjectGroup[] | undefined => {
    if (!conversations.data) return undefined;
    if (conversations.data.length === 0) return [];
    if (!catalogueGroups.data) return undefined;
    return catalogueGroups.data.flatMap((group) => {
      const workspaceIds = new Set<WorkspaceId>(group.workspaceIds);
      const chats = conversations.data
        .filter((conversation) =>
          workspaceIds.has(conversation.workspaceId as WorkspaceId),
        )
        .map(({ id, workspaceId, title }) => ({
          id,
          workspaceId,
          title,
        }));
      return chats.length > 0
        ? [{ id: group.id, name: group.name, chats }]
        : [];
    });
  }, [catalogueGroups.data, conversations.data]);

  return { data };
}
