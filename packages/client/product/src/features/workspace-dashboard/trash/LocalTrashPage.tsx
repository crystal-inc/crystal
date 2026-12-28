import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useLocalTrash } from './queries/useLocalTrash';
export function LocalTrashPage() {
  const { query, restore } = useLocalTrash();
  return (
    <section aria-label='Local trash' className='space-y-4 p-5'>
      <h1 className='text-title font-semibold'>Local trash</h1>
      <p className='text-label text-foreground-muted'>
        Files stay here until you restore them.
      </p>
      {query.isPending ? (
        <LoadingStatus label='Loading trash' />
      ) : query.isError ? (
        <p role='alert'>
          Local trash could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : !query.data?.length ? (
        <p>Trash is empty.</p>
      ) : (
        <ul className='space-y-3'>
          {query.data.map((file) => (
            <li
              key={file.id}
              className='flex items-center justify-between rounded-lg bg-app-control p-3'
            >
              <p>{file.name}</p>
              <Button
                disabled={restore.isPending}
                onClick={() => restore.mutate(file.id)}
              >
                Restore file
              </Button>
            </li>
          ))}
        </ul>
      )}
      {restore.isError ? (
        <p role='alert'>
          The file could not be restored. Retry after local storage is
          available.
        </p>
      ) : null}
    </section>
  );
}
