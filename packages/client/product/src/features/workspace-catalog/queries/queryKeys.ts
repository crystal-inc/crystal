import type {
  TeamId,
  UserId,
  WorkspaceId,
  WorkspaceQuery,
} from '@repo/workspace';

export const workspaceCatalogQueryKeys = {
  all: ['workspace-catalog'] as const,
  currentTeam: (userId: UserId) =>
    [...workspaceCatalogQueryKeys.all, 'current-team', userId] as const,
  projects: (teamId: TeamId | null) =>
    [...workspaceCatalogQueryKeys.all, 'projects', teamId] as const,
  workspaceSummary: (
    teamId: TeamId | null,
    userId: UserId,
    workspaceId: WorkspaceId | null,
  ) =>
    [
      ...workspaceCatalogQueryKeys.all,
      'workspace-summary',
      teamId,
      userId,
      workspaceId,
    ] as const,
  collections: () => [...workspaceCatalogQueryKeys.all, 'collections'] as const,
  collection: (query: WorkspaceQuery) => {
    switch (query.kind) {
      case 'recent':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          'recent',
          query.teamId,
          query.userId,
        ] as const;
      case 'drafts':
      case 'shared-with-me':
      case 'favorites':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          query.kind,
          query.userId,
        ] as const;
      case 'project':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          'project',
          query.teamId,
          query.projectId,
        ] as const;
    }
  },
};
