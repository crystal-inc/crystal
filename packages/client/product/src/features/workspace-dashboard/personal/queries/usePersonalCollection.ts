import {
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { type ProjectRecord } from '@repo/api-contracts';

export type PersonalCollection = 'drafts' | 'shared-with-me';
export function usePersonalCollection(kind: PersonalCollection) {
  const { catalog, identity, hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useWorkspaceCatalogResourceQuery({
    enabled: hosted?.version !== 2 || active,
    key: ['collections', hosted?.scope.key ?? identity.userId, kind],
    queryFn: async () => {
      const projects: ProjectRecord[] = [];
      if (kind === 'shared-with-me' && hosted?.version === 2) {
        const cursors = new Set<string>();
        let after: string | null = null;
        do {
          const page = await hosted.api.catalog.projects.list(
            { kind: 'shared-with-me', page: { after, limit: 100 } },
            { signal: hosted.scope.signal },
          );
          projects.push(...page.items);
          after = page.next;
          if (after && cursors.has(after))
            throw new Error('Repeated catalog cursor');
          if (after) cursors.add(after);
        } while (after !== null);
      }
      const items = await catalog.listWorkspaces({
        kind,
        userId: identity.userId,
      });
      hosted?.scope.assertActive();
      return { items, projects };
    },
    ...queryOptions,
  });
  return { ...query, retired: hosted?.version === 2 && !active };
}
