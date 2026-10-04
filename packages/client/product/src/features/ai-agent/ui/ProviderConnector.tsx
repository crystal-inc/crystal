import type { LocalAiHost } from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProviderPreparation } from '../core/hooks/useProviderPreparation';

export function ProviderConnector({
  prepare,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
}) {
  const { progress, error, start } = useProviderPreparation(prepare);
  return (
    <details
      className='text-caption text-foreground-muted'
      onToggle={(event) => {
        if (event.currentTarget.open) void start();
      }}
    >
      <summary className='cursor-pointer'>Connect Codex</summary>
      <div className='mt-2 flex max-w-56 flex-col gap-2'>
        {progress?.phase === 'starting' ? (
          <>
            <p role='status'>Starting Codex download…</p>
            <progress aria-label='Preparing Codex' className='w-full' />
          </>
        ) : null}
        {progress?.phase === 'downloading' ? (
          <>
            <p role='status'>
              Downloading Codex…{' '}
              {Math.floor((progress.receivedBytes / progress.totalBytes) * 100)}
              %
            </p>
            <progress
              aria-label='Downloading Codex'
              value={progress.receivedBytes}
              max={progress.totalBytes}
              className='w-full'
            />
          </>
        ) : null}
        {progress?.phase === 'verifying' ? (
          <>
            <p role='status'>Verifying Codex…</p>
            <progress aria-label='Verifying Codex' className='w-full' />
          </>
        ) : null}
        {progress?.phase === 'ready' ? (
          <p role='status'>Codex is ready to connect.</p>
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
