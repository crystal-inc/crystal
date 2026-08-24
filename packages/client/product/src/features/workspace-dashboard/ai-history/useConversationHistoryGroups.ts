import { useQuery } from '@tanstack/react-query';
import type { TeamId, WorkspaceId } from '@repo/workspace';
import { useConversationService } from '@/features/conversations';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import type { AiHistoryProjectGroup } from './types';

export function useConversationHistoryGroups(teamId: TeamId) {
  const conversations = useConversationService();
  const workspaces = useWorkspaceCatalog();

  return useQuery({
    queryKey: ['conversations', 'history', teamId],
    queryFn: async (): Promise<AiHistoryProjectGroup[]> => {
      const [conversationRecords, projects] = await Promise.all([
        conversations.application.list(),
        workspaces.catalog.listProjects(teamId),
      ]);
      const activeProjects = projects.filter(
        (project) => project.trashedAt === null,
      );
      const projectWorkspaces = await Promise.all(
        activeProjects.map(async (project) => ({
          project,
          workspaces: await workspaces.catalog.listWorkspaces({
            kind: 'project',
            teamId,
            projectId: project.id,
          }),
        })),
      );
      const projectByWorkspace = new Map(
        projectWorkspaces.flatMap(({ project, workspaces: summaries }) =>
          summaries
            .filter((workspace) => workspace.trashedAt === null)
            .map((workspace) => [workspace.id, project.id] as const),
        ),
      );

      return projectWorkspaces.flatMap(({ project }) => {
        const chats = conversationRecords
          .filter(
            (conversation) =>
              projectByWorkspace.get(
                conversation.workspaceId as WorkspaceId,
              ) === project.id,
          )
          .map(({ id, workspaceId, title }) => ({ id, workspaceId, title }));
        return chats.length > 0
          ? [{ id: project.id, name: project.name, chats }]
          : [];
      });
    },
    ...conversations.queryOptions,
  });
}
