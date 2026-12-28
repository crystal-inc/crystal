import type {
  TeamId,
  UserId,
  WorkspaceId,
  WorkspaceQuery,
} from '@repo/workspace';

export const workspaceCatalogQueryKeys = {
  all: ['workspace-catalog'] as const,
  resource: (key: readonly unknown[], nativeScope?: string) =>
    [
      'workspace-catalog',
      ...(nativeScope ? ['native', nativeScope] : []),
      ...key,
    ] as const,
  currentTeam: (userId: UserId, scope?: string) =>
    [
      ...workspaceCatalogQueryKeys.all,
      'current-team',
      userId,
      ...(scope ? [scope] : []),
    ] as const,
  projects: (teamId: TeamId | null, scope?: string) =>
    [
      ...workspaceCatalogQueryKeys.all,
      'projects',
      teamId,
      ...(scope ? [scope] : []),
    ] as const,
  workspaceSummaries: () =>
    [...workspaceCatalogQueryKeys.all, 'workspace-summary'] as const,
  workspaceSummary: (
    _teamId: TeamId | null,
    userId: UserId,
    workspaceId: WorkspaceId | null,
    scope?: string,
  ) =>
    [
      ...workspaceCatalogQueryKeys.workspaceSummaries(),
      userId,
      workspaceId,
      ...(scope ? [scope] : []),
    ] as const,
  collections: () => [...workspaceCatalogQueryKeys.all, 'collections'] as const,
  /** Whether `queryKey` is a Recent list's, built by `collection` below. */
  isRecentCollection: (queryKey: readonly unknown[]) => {
    const collections = workspaceCatalogQueryKeys.collections();
    if (!collections.every((part, index) => queryKey[index] === part))
      return false;
    // ['workspace-catalog', 'collections', scope?, 'recent', teamId, userId]
    const rest = queryKey.slice(collections.length);
    return rest.length === 4 ? rest[1] === 'recent' : rest[0] === 'recent';
  },
  collection: (query: WorkspaceQuery, scope?: string) => {
    switch (query.kind) {
      case 'recent':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          ...(scope ? [scope] : []),
          'recent',
          query.teamId,
          query.userId,
        ] as const;
      case 'drafts':
      case 'shared-with-me':
      case 'favorites':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          ...(scope ? [scope] : []),
          query.kind,
          query.userId,
        ] as const;
      case 'project':
        return [
          ...workspaceCatalogQueryKeys.collections(),
          ...(scope ? [scope] : []),
          'project',
          query.teamId,
          query.projectId,
        ] as const;
    }
  },
};
