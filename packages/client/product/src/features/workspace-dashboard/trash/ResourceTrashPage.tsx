import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ResourceRef } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { collectResourcePages } from '../resource-transfer/TransferResourceDialog';
export function ResourceTrashPage({
  scope,
}: {
  scope: 'personal' | { teamId: string };
}) {
  const { hosted, queryOptions, mutationOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const client = useQueryClient();
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'resource-trash',
      hosted?.scope.key,
      scope,
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Trash unavailable');
      const items = await collectResourcePages((after) =>
        hosted.api.catalog.trash.list(
          {
            scope:
              scope === 'personal'
                ? { kind: 'personal' }
                : { kind: 'team', teamId: scope.teamId },
            page: { after, limit: 100 },
          },
          { signal },
        ),
      );
      hosted.scope.assertActive();
      return items;
    },
  });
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
        if (!hosted.scope.signal.aborted)
          await client.invalidateQueries({
            queryKey: workspaceCatalogQueryKeys.all,
          });
      }
      hosted.scope.assertActive();
    },
  });
  return (
    <section
      aria-label={scope === 'personal' ? 'Personal trash' : 'Team trash'}
      className='space-y-4 p-5'
    >
      <h1 className='text-title font-semibold'>
        {scope === 'personal' ? 'Personal trash' : 'Team trash'}
      </h1>
      <p className='text-label text-foreground-muted'>
        Deleted resources can be recovered for 30 days from their original
        deletion. Restoring does not renew revoked access or invitations.
      </p>
      {!active ? (
        <p>Trash is unavailable for this session.</p>
      ) : query.isPending ? (
        <p role='status'>Loading trash…</p>
      ) : query.isError ? (
        <p role='alert'>
          Trash could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : query.data.length === 0 ? (
        <p>Trash is empty.</p>
      ) : (
        <ul className='space-y-3'>
          {query.data.map((entry) => (
            <li
              key={`${entry.resource.kind}:${entry.resource.id}`}
              className='flex flex-wrap items-center justify-between gap-3 rounded-lg bg-app-control p-3'
            >
              <div>
                <p>{entry.name}</p>
                <p className='text-caption'>
                  {entry.resource.kind === 'workspace'
                    ? 'File'
                    : entry.resource.kind === 'project'
                      ? 'Project'
                      : 'Team'}{' '}
                  · Recover before{' '}
                  <time dateTime={new Date(entry.expiresAt).toISOString()}>
                    {new Date(entry.expiresAt).toLocaleString()}
                  </time>
                </p>
                {!entry.capabilities.canRestore ? (
                  <p className='text-caption'>
                    Recovery unavailable. A deleted parent must be restored
                    first; team recovery requires an owner.
                  </p>
                ) : null}
              </div>
              {entry.capabilities.canRestore ? (
                <Button
                  disabled={restore.isPending || query.isFetching}
                  onClick={() =>
                    void restore
                      .mutateAsync(entry.resource)
                      .catch(() => undefined)
                  }
                >
                  Restore{' '}
                  {entry.resource.kind === 'workspace'
                    ? 'file'
                    : entry.resource.kind}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {active && restore.isError ? (
        <p role='alert'>
          This resource could not be restored. Its access or recovery window may
          have changed.
        </p>
      ) : null}
    </section>
  );
}
