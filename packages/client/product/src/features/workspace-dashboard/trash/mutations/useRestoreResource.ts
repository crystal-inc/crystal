import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
import { type ResourceRef } from '@repo/api-contracts';
export function useRestoreResource() {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const restore = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async (resource: ResourceRef) => {
      if (!hosted) throw new Error('Trash unavailable');
      hosted.scope.assertActive();
      try {
        await hosted.api.catalog.trash.restore(
          { resource },
          { signal: hosted.scope.signal },
        );
      } finally {
        if (!hosted.scope.signal.aborted) await client.invalidate();
      }
      hosted.scope.assertActive();
    },
  });
  return restore;
}
