import { useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ContentResourceRef } from '@repo/api-contracts';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import {
  createHostedCatalogApi,
  type HostedCatalogRuntime,
} from '@/features/workspace-catalog/hostedCatalogApi';

export function useSharingScopeActive(
  hosted: HostedCatalogRuntime | undefined,
) {
  return useSyncExternalStore(
    (notify) => {
      hosted?.scope.signal.addEventListener('abort', notify);
      return () => hosted?.scope.signal.removeEventListener('abort', notify);
    },
    () => hosted?.version === 2 && !hosted.scope.signal.aborted,
    () => false,
  );
}
export const sharingQueryKeys = {
  resource: (scope: string | undefined, resource: ContentResourceRef) =>
    [
      ...workspaceCatalogQueryKeys.all,
      'sharing',
      scope,
      resource.kind,
      resource.id,
    ] as const,
};
export function useResourceSharing(resource: ContentResourceRef) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useQuery({
    ...queryOptions,
    staleTime: 0,
    queryKey: [
      ...sharingQueryKeys.resource(hosted?.scope.key, resource),
      'details',
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Sharing is unavailable.');
      hosted.scope.assertActive();
      const data = await createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture(resource),
      ).sharing.details({ resource }, { signal });
      hosted.scope.assertActive();
      return data;
    },
  });
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const cursor = pages[pages.length - 1] ?? null;
  const requests = useQuery({
    ...queryOptions,
    staleTime: 0,
    queryKey: [
      ...sharingQueryKeys.resource(hosted?.scope.key, resource),
      'requests',
      cursor,
    ],
    enabled:
      active &&
      !query.isError &&
      !!query.data?.sharing.access.capabilities.canManageAccess,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Sharing is unavailable.');
      const data = await hosted.api.sharing.accessRequests.list(
        { resource, page: { after: cursor, limit: 30 } },
        { signal },
      );
      hosted.scope.assertActive();
      return data;
    },
  });
  return {
    ...query,
    active,
    requests,
    hasPreviousRequests: pages.length > 1,
    nextRequests: () => {
      if (requests.data?.next)
        setPages((previous) => [...previous, requests.data.next]);
    },
    previousRequests: () =>
      setPages((previous) =>
        previous.length > 1 ? previous.slice(0, -1) : previous,
      ),
  };
}

export function useAccessRequestAvailability(resource: ContentResourceRef) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useQuery({
    ...queryOptions,
    staleTime: 0,
    queryKey: [
      ...sharingQueryKeys.resource(hosted?.scope.key, resource),
      'availability',
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Access requests are unavailable.');
      const value = await hosted.api.sharing.accessRequests.availability(
        { resource },
        { signal },
      );
      hosted.scope.assertActive();
      return value;
    },
  });
  return { ...query, active };
}
