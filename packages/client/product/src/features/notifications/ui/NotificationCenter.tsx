import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNotifications } from '../queries/useNotifications';
const labels = {
  invitation: 'Invitation',
  'access-request': 'Access request',
  'access-request-result': 'Access request result',
  'membership-changed': 'Membership changed',
  'sharing-changed': 'Sharing changed',
};
export function NotificationCenter() {
  const query = useNotifications();
  return (
    <section aria-label='Personal notifications' className='space-y-4 p-4'>
      <h2 className='text-title font-semibold'>Notifications</h2>
      {!query.active ? (
        <p role='status'>Notifications are unavailable for this session.</p>
      ) : query.isPending ? (
        <LoadingStatus label='Loading notifications' />
      ) : query.isError ? (
        <p role='alert'>
          Notifications could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : !query.data?.length ? (
        <p>No notifications yet.</p>
      ) : (
        <ul className='space-y-3'>
          {query.data.map((n) => (
            <li
              key={n.id}
              className='flex items-center justify-between gap-3 rounded-lg bg-app-control p-3'
            >
              <div>
                <p>{labels[n.kind]}</p>
                <time
                  className='text-caption text-foreground-muted'
                  dateTime={new Date(n.createdAt).toISOString()}
                >
                  {new Date(n.createdAt).toLocaleString()}
                </time>
                {n.resource ? (
                  <p className='text-caption'>
                    {n.resource.kind} · {n.resource.id}
                  </p>
                ) : null}
              </div>
              {n.readAt === null ? (
                <Button
                  disabled={query.markRead.isPending}
                  onClick={() =>
                    void query.markRead.mutateAsync(n.id).catch(() => undefined)
                  }
                >
                  Mark as read
                </Button>
              ) : (
                <span className='text-caption'>Read</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {query.active && query.markRead.isError ? (
        <p role='alert'>Could not mark the notification as read. Try again.</p>
      ) : null}
    </section>
  );
}
