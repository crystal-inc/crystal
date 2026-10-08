import { useQuery } from '@tanstack/react-query';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import type { ProjectRecord, TrashEntry } from '@repo/api-contracts';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';

export type PersonalCollection =
  | 'drafts'
  | 'shared-with-me'
  | 'favorites'
  | 'resource-trash';
export function usePersonalCollection(kind: PersonalCollection) {
  const { catalog, identity, hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useQuery({
    enabled: hosted?.version !== 2 || active,
    queryKey: [
      ...workspaceCatalogQueryKeys.collections(),
      hosted?.scope.key ?? identity.userId,
      kind,
    ],
    queryFn: async () => {
      if (kind !== 'resource-trash') {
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
        return { kind: 'workspaces' as const, items, projects };
      }
      if (hosted?.version !== 2) return { kind: 'unavailable' as const };
      const items: TrashEntry[] = [];
      const cursors = new Set<string>();
      let after: string | null = null;
      do {
        const page = await hosted.api.catalog.trash.list(
          { scope: { kind: 'personal' }, page: { after, limit: 100 } },
          { signal: hosted.scope.signal },
        );
        items.push(...page.items);
        after = page.next;
        if (after && cursors.has(after))
          throw new Error('Repeated catalog cursor');
        if (after) cursors.add(after);
      } while (after !== null);
      return { kind: 'trash' as const, items };
    },
    ...queryOptions,
  });
  return { ...query, retired: hosted?.version === 2 && !active };
}
