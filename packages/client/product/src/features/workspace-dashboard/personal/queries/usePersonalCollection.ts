import { useMemo } from 'react';
import {
  collectResourcePages,
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { lastUsedFirst } from '../../shared/lastUsedFirst';

export type PersonalCollection = 'drafts' | 'shared-with-me';

/** A person's own files, or those shared with them, the one opened last first. */
export function usePersonalCollection(kind: PersonalCollection) {
  const { identity, hosted } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const retired = hosted?.version === 2 && !active;
  const files = useWorkspaceCollection(
    { kind, userId: identity.userId },
    { enabled: !retired },
  );
  const projects = useSharedProjects(kind === 'shared-with-me' && active);
  const items = useMemo(() => lastUsedFirst(files.data ?? []), [files.data]);
  return {
    items,
    projects: projects.data ?? [],
    isPending: files.isPending || projects.isLoading,
    isFetching: files.isFetching || projects.isFetching,
    isError: files.isError || projects.isError,
    refetch: () => Promise.all([files.refetch(), projects.refetch()]),
    retired,
  };
}

/** Projects shared with this person directly: only a hosted catalog has them. */
function useSharedProjects(enabled: boolean) {
  const { hosted } = useWorkspaceCatalog();
  return useWorkspaceCatalogResourceQuery({
    enabled,
    key: ['shared-projects', hosted?.scope.key],
    queryFn: async () => {
      if (!hosted) throw new Error('Shared projects are unavailable.');
      const projects = await collectResourcePages((after) =>
        hosted.api.catalog.projects.list(
          { kind: 'shared-with-me', page: { after, limit: 100 } },
          { signal: hosted.scope.signal },
        ),
      );
      hosted.scope.assertActive();
      return projects;
    },
  });
}
