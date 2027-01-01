import type {
  TeamId,
  UserId,
  WorkspaceId,
  WorkspaceQuery,
} from '@repo/workspace';

const ORDERED_BY_VISIT: ReadonlySet<unknown> = new Set<WorkspaceQuery['kind']>([
  'recent',
  'drafts',
  'shared-with-me',
]);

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
  /**
   * Whether `queryKey`, built by `collection` below, is that of a list shown with the file opened
   * last first.
   */
  isOrderedByVisit: (queryKey: readonly unknown[]) => {
    const collections = workspaceCatalogQueryKeys.collections();
    if (!collections.every((part, index) => queryKey[index] === part))
      return false;
    // ['workspace-catalog', 'collections', scope?, kind, ...]
    const [first, second] = queryKey.slice(collections.length);
    return ORDERED_BY_VISIT.has(first) || ORDERED_BY_VISIT.has(second);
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
