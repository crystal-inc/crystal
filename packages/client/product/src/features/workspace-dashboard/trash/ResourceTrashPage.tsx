import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { LocalTrashPage } from './LocalTrashPage';
import { useResourceTrash } from './queries/useResourceTrash';
import { useRestoreResource } from './mutations/useRestoreResource';

import { Button } from '@repo/ui-kit/buttons/Button';

function HostedResourceTrashPage({
  scope,
}: {
  scope: 'personal' | { teamId: string };
}) {
  const { query, active } = useResourceTrash(scope);
  const restore = useRestoreResource();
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

export function ResourceTrashPage({
  scope,
}: {
  scope: 'personal' | { teamId: string };
}) {
  const { catalog } = useWorkspaceCatalog();
  return getLocalWorkspaceCatalogBinding(catalog) ? (
    <LocalTrashPage />
  ) : (
    <HostedResourceTrashPage scope={scope} />
  );
}
