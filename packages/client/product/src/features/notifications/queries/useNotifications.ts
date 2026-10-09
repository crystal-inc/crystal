import {
  useWorkspaceCatalogResourceCache,
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCatalog,
  collectResourcePages,
} from '@/features/workspace-catalog';

import { useMutation } from '@tanstack/react-query';

import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';

export function useNotifications() {
  const { hosted, queryOptions, mutationOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const client = useWorkspaceCatalogResourceCache();
  const query = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['notifications', hosted?.scope.key],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Notifications unavailable');
      const items = await collectResourcePages((after) =>
        hosted.api.notifications.list(
          { page: { after, limit: 100 } },
          { signal },
        ),
      );
      hosted.scope.assertActive();
      return items;
    },
  });
  const markRead = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async (notificationId: string) => {
      if (!hosted) throw new Error('Notifications unavailable');
      hosted.scope.assertActive();
      await hosted.api.notifications.markRead(
        { notificationId },
        { signal: hosted.scope.signal },
      );
      hosted.scope.assertActive();
      await client.invalidate(['notifications', hosted.scope.key]);
      hosted.scope.assertActive();
    },
  });
  return {
    ...query,
    active,
    data: active && !query.isError ? query.data : undefined,
    markRead,
  };
}
