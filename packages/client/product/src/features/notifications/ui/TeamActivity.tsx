import { useQuery } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { collectResourcePages } from '@/features/workspace-dashboard/resource-transfer/TransferResourceDialog';
export function TeamActivity({ teamId }: { teamId: string }) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'team-activity',
      hosted?.scope.key,
      teamId,
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Activity unavailable');
      const items = await collectResourcePages((after) =>
        hosted.api.notifications.teamActivity(
          { teamId, page: { after, limit: 100 } },
          { signal },
        ),
      );
      hosted.scope.assertActive();
      return items;
    },
  });
  return (
    <section aria-label='Team activity' className='space-y-3'>
      <h2 className='text-title font-semibold'>Team activity</h2>
      {!active ? (
        <p>Team activity is unavailable for this session.</p>
      ) : query.isPending ? (
        <p role='status'>Loading activity…</p>
      ) : query.isError ? (
        <p role='alert'>
          Team activity is available to team administrators.{' '}
          <Button onClick={() => void query.refetch()}>Retry activity</Button>
        </p>
      ) : query.data.length === 0 ? (
        <p>No team activity yet.</p>
      ) : (
        <ul>
          {query.data.map((event) => (
            <li key={event.seq} className='py-2 text-label'>
              {event.kind} · {event.resource.kind} {event.resource.id}
              <time
                className='ml-2 text-caption'
                dateTime={new Date(event.createdAt).toISOString()}
              >
                {new Date(event.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
