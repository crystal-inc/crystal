import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { useTeamActivity } from '../queries/useTeamActivity';

import { Button } from '@repo/ui-kit/buttons/Button';

export function TeamActivity({ teamId }: { teamId: string }) {
  const { query, active } = useTeamActivity(teamId);
  return (
    <section aria-label='Team activity' className='space-y-3'>
      <h2 className='text-title font-semibold'>Team activity</h2>
      {!active ? (
        <p>Team activity is unavailable for this session.</p>
      ) : query.isPending ? (
        <LoadingStatus label='Loading activity' />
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
