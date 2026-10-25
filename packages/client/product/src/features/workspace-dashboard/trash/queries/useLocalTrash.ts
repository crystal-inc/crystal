import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { useMutation } from '@tanstack/react-query';
import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCatalogResourceCache,
} from '@/features/workspace-catalog';
export function useLocalTrash() {
  const { catalog, identity, queryOptions, mutationOptions } =
    useWorkspaceCatalog();
  const binding = getLocalWorkspaceCatalogBinding(catalog)!;
  const cache = useWorkspaceCatalogResourceCache();
  const query = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['local-trash'],
    queryFn: () => binding.trash.list(),
  });
  const restore = useMutation({
    ...mutationOptions,
    mutationFn: (id: Parameters<typeof binding.trash.restore>[0]) =>
      binding.trash.restore(id, identity.userId, Date.now()),
    onSettled: () => cache.invalidate(),
  });
  return { query, restore };
}
