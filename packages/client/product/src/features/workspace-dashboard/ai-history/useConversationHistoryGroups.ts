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
    const knownWorkspaceIds = new Set<WorkspaceId>(
      catalogueGroups.data.flatMap((group) => group.workspaceIds),
    );
    const availableGroups = catalogueGroups.data.flatMap((group) => {
      const workspaceIds = new Set<WorkspaceId>(group.workspaceIds);
      const chats = conversations.data
        .filter((conversation) =>
          workspaceIds.has(conversation.workspaceId as WorkspaceId),
        )
        .map(({ id, workspaceId, title }) => ({
          id,
          workspaceId,
          title,
          workspaceAvailable: true,
        }));
      return chats.length > 0
        ? [{ id: group.id, name: group.name, chats }]
        : [];
    });
    const unavailableChats = conversations.data
      .filter(
        (conversation) =>
          !knownWorkspaceIds.has(conversation.workspaceId as WorkspaceId),
      )
      .map(({ id, workspaceId, title }) => ({
        id,
        workspaceId,
        title,
        workspaceAvailable: false,
      }));
    return unavailableChats.length === 0
      ? availableGroups
      : [
          ...availableGroups,
          {
            id: 'workspace-unavailable',
            name: 'Workspace unavailable',
            chats: unavailableChats,
          },
        ];
  }, [catalogueGroups.data, conversations.data]);

  return { data };
}
