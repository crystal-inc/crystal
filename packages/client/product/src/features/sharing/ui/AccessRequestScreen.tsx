import { useState } from 'react';
import { StatusScreenFrame } from '@/shared/app-shell/layouts/StatusScreenFrame';
import type { AccessLevel, ContentResourceRef } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { useAccessRequestAvailability } from '../queries/useResourceSharing';
import { useSharingActions } from '../mutations/useSharingActions';

/** Resource IDs never authorize or name a private resource. The server supplies eligibility. */
export function AccessRequestScreen({
  resource,
  accessRemoved = false,
  onRetry,
  onBack,
}: {
  resource: ContentResourceRef;
  accessRemoved?: boolean;
  onRetry?(): void;
  onBack?(): void;
}) {
  const context = useOptionalWorkspaceCatalog();
  const content = (
    <section
      aria-label='Resource access'
      className='flex min-h-[320px] flex-col items-center justify-center gap-4 px-6 py-10'
    >
      <h1 className='text-title font-semibold'>
        {accessRemoved
          ? 'Access removed'
          : `This ${resource.kind === 'workspace' ? 'file' : 'project'} could not be opened`}
      </h1>
      <p className='max-w-md text-center text-label text-foreground-muted'>
        It may be unavailable or you may need permission. Check your signed-in
        account.
      </p>
      {context?.hosted?.version === 2 ? (
        <RequestAccess
          key={`${context.hosted.scope.key}:${resource.kind}:${resource.id}`}
          resource={resource}
        />
      ) : (
        <p className='text-label'>
          Access requests are unavailable until the account connection is ready.
        </p>
      )}
      {onRetry ? <Button onClick={onRetry}>Try opening again</Button> : null}
    </section>
  );
  return onBack ? (
    <StatusScreenFrame onBack={onBack}>
      <div className='flex min-h-dvh flex-col justify-center py-12'>
        {content}
      </div>
    </StatusScreenFrame>
  ) : (
    content
  );
}
function RequestAccess({ resource }: { resource: ContentResourceRef }) {
  const query = useAccessRequestAvailability(resource);
  const actions = useSharingActions(resource);
  const [level, setLevel] = useState<AccessLevel>('view');
  if (!query.active)
    return (
      <p role='alert'>Your session has ended. Sign in again to continue.</p>
    );
  if (query.isPending) return <p role='status'>Checking access requests…</p>;
  if (query.isError)
    return (
      <>
        <p role='alert'>Could not check whether access can be requested.</p>
        <Button onClick={() => void query.refetch()}>Retry access check</Button>
      </>
    );
  if (!query.data.canRequest)
    return <p role='status'>Access cannot be requested for this resource.</p>;
  const request = query.data.request;
  return (
    <div className='flex w-full max-w-sm flex-col gap-3'>
      {request?.status === 'pending' ? (
        <p role='status'>Your request for {request.level} access is pending.</p>
      ) : (
        <form
          className='flex flex-col gap-3'
          onSubmit={(event) => {
            event.preventDefault();
            if (!query.isFetching) void actions.request(level);
          }}
        >
          {request?.status === 'approved' ? (
            <p role='status'>
              Your previous request was approved. Try opening again, or request
              access again if it has changed.
            </p>
          ) : null}
          {request?.status === 'denied' ? (
            <p role='status'>
              Your previous request was declined. You can request access again.
            </p>
          ) : null}
          <label className='flex flex-col gap-1 text-label'>
            Requested access
            <select
              value={level}
              disabled={actions.isPending || query.isFetching}
              onChange={(event) =>
                setLevel(event.target.value === 'edit' ? 'edit' : 'view')
              }
              className='h-9 rounded-lg bg-app-control px-3'
            >
              <option value='view'>Can view</option>
              <option value='edit'>Can edit</option>
            </select>
          </label>
          <p className='text-caption text-foreground-muted'>
            This requests access to this resource only. It does not request team
            membership.
          </p>
          <Button
            type='submit'
            variant='primary'
            disabled={actions.isPending || query.isFetching}
          >
            {actions.isPending ? 'Requesting…' : 'Request access'}
          </Button>
        </form>
      )}
      {actions.error ? <p role='alert'>{actions.error}</p> : null}
      <Button
        disabled={query.isFetching || actions.isPending}
        onClick={() => void query.refetch()}
      >
        Refresh request status
      </Button>
    </div>
  );
}
