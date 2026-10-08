import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { collectResourcePages } from '@/features/workspace-dashboard/resource-transfer/TransferResourceDialog';
export function useNotifications() {
  const { hosted, queryOptions, mutationOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const client = useQueryClient();
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'notifications',
      hosted?.scope.key,
    ],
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
      await client.invalidateQueries({
        queryKey: [
          ...workspaceCatalogQueryKeys.all,
          'notifications',
          hosted.scope.key,
        ],
      });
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
