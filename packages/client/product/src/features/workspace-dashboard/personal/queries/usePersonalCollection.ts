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
    projects: projects?.data ?? [],
    isPending: files.isPending || projects?.isPending === true,
    isFetching: files.isFetching || projects?.isFetching === true,
    isError: files.isError || projects?.isError === true,
    refetch: () => Promise.all([files.refetch(), projects?.refetch()]),
    retired,
  };
}

/** Projects shared with this person directly: only a hosted catalog has them. */
function useSharedProjects(wanted: boolean) {
  const { hosted } = useWorkspaceCatalog();
  const query = useWorkspaceCatalogResourceQuery({
    enabled: wanted,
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
  // Even when it is not enabled, a query holds what another screen read, and can be read by hand.
  return wanted ? query : undefined;
}
