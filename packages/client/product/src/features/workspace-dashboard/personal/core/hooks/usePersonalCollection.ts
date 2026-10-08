import { useQuery } from '@tanstack/react-query';
import type { TrashEntry } from '@repo/api-contracts';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';

export type PersonalCollection =
  | 'drafts'
  | 'shared-with-me'
  | 'favorites'
  | 'resource-trash';
export function usePersonalCollection(kind: PersonalCollection) {
  const { catalog, identity, hosted, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    queryKey: [
      ...workspaceCatalogQueryKeys.collections(),
      hosted?.scope.key ?? identity.userId,
      kind,
    ],
    queryFn: async () => {
      if (kind !== 'resource-trash')
        return {
          kind: 'workspaces' as const,
          items: await catalog.listWorkspaces({
            kind,
            userId: identity.userId,
          }),
        };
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
}
