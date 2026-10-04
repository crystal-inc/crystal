import type { LocalAiHost, ManagedProvider } from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProviderPreparation } from '../core/hooks/useProviderPreparation';

export function ProviderConnector({
  prepare,
  provider,
  name,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  provider: ManagedProvider;
  name: string;
}) {
  const { progress, error, start } = useProviderPreparation(
    prepare,
    provider,
    name,
  );
  return (
    <details
      className='text-caption text-foreground-muted'
      onToggle={(event) => {
        if (event.currentTarget.open) void start();
      }}
    >
      <summary className='cursor-pointer'>Connect {name}</summary>
      <div className='mt-2 flex max-w-56 flex-col gap-2'>
        {progress?.phase === 'starting' ? (
          <>
            <p role='status'>Starting {name} download…</p>
            <progress aria-label={`Preparing ${name}`} className='w-full' />
          </>
        ) : null}
        {progress?.phase === 'downloading' ? (
          <>
            <p role='status'>
              Downloading {name}…{' '}
              {Math.floor((progress.receivedBytes / progress.totalBytes) * 100)}
              %
            </p>
            <progress
              aria-label={`Downloading ${name}`}
              value={progress.receivedBytes}
              max={progress.totalBytes}
              className='w-full'
            />
          </>
        ) : null}
        {progress?.phase === 'verifying' ? (
          <>
            <p role='status'>Verifying {name}…</p>
            <progress aria-label={`Verifying ${name}`} className='w-full' />
          </>
        ) : null}
        {progress?.phase === 'ready' ? (
          <p role='status'>{name} is ready to connect.</p>
        ) : null}
        {error ? (
          <>
            <p role='alert'>{error}</p>
            <Button variant='ghost' onClick={() => void start()}>
              Try again
            </Button>
          </>
        ) : null}
      </div>
    </details>
  );
}
