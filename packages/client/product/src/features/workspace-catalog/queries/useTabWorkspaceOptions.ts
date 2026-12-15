import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useWorkspaceCatalogResourceQuery } from './useWorkspaceCatalogResourceQuery';
import { collectCatalogWorkspaces } from '../application/collectCatalogWorkspaces';

/** Metadata only: never acquire every document just to search its name. */
export function useTabWorkspaceOptions() {
  const { catalog, identity, hosted } = useWorkspaceCatalog();
  return useWorkspaceCatalogResourceQuery({
    key: ['tab-workspaces', identity.userId, hosted?.scope.key],
    queryFn: async () =>
      (await collectCatalogWorkspaces(catalog, identity.userId)).sort(
        (a, b) =>
          (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) ||
          a.name.localeCompare(b.name),
      ),
  });
}
