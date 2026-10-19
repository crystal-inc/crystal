import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
  createHostedCatalogApi,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
import {
  type ResourceRef,
  type TransferDestination,
} from '@repo/api-contracts';
import {
  type useResourceTransferPreview,
  type useResourceTransferQueries,
} from '../queries/useResourceTransferQueries';
export function useResourceTransferMutation({
  resource,
  sourceOrigin,
  targetOrigin,
  destination,
  preview,
  source,
  targetBusy,
  alive,
  setChanged,
  onTransferred,
}: {
  resource: ResourceRef;
  sourceOrigin?: ResourceOrigin;
  targetOrigin?: ResourceOrigin;
  destination?: TransferDestination;
  preview: ReturnType<typeof useResourceTransferPreview>;
  source: ReturnType<typeof useResourceTransferQueries>['source'];
  targetBusy: boolean;
  alive: { current: boolean };
  setChanged(value: boolean): void;
  onTransferred(): void;
}) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const transfer = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (
        !hosted ||
        !destination ||
        !preview.data ||
        preview.isFetching ||
        targetBusy ||
        source.isFetching ||
        !source.data?.capabilities.canTransfer
      )
        throw new Error('Refresh the transfer preview');
      const expectedVersion = preview.data.authorizationVersion;
      hosted.scope.assertActive();
      try {
        const moved = await createHostedCatalogApi(
          hosted.scope,
          sourceOrigin,
          targetOrigin,
        ).catalog.transfers.commit(
          { resource, destination, expectedVersion },
          { signal: hosted.scope.signal },
        );
        hosted.scope.assertActive();
        if (targetOrigin?.linkId && resource.kind === 'workspace') {
          if (
            moved.id !== resource.id ||
            !('location' in moved) ||
            moved.location.kind !== 'project' ||
            moved.location.projectId !== targetOrigin.resource.id
          )
            throw new Error('Transfer receipt does not match its destination.');
          if (alive.current && moved.capabilities.canView)
            hosted.links.remember(
              new URL(
                `/workspace/${encodeURIComponent(moved.id)}?${new URLSearchParams({ linkId: targetOrigin.linkId })}`,
                hosted.scope.endpoint,
              ).href,
            );
        }
      } catch (error) {
        if (alive.current && !hosted.scope.signal.aborted) {
          setChanged(true);
          await client.invalidate();
        }
        throw error;
      }
      hosted.scope.assertActive();
      await client.invalidate();
      hosted.scope.assertActive();
      if (alive.current) onTransferred();
    },
  });
  return transfer;
}
