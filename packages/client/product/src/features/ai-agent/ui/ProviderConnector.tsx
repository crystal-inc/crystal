import type { LocalAiHost, ManagedProvider } from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProviderConnection } from '../core/hooks/useProviderConnection';
import { useProviderPreparation } from '../core/hooks/useProviderPreparation';
import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

const progressClassName =
  'block h-1.5 w-full overflow-hidden rounded-full border-0 bg-foreground/10 text-foreground appearance-none [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-foreground/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-foreground [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-foreground';

export function ProviderConnector({
  prepare,
  provider,
  name,
  connect,
  onConnected,
  onPrepared,
  summary,
  className,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  provider: ManagedProvider;
  name: string;
  connect?: LocalAiHost['connectProvider'];
  onConnected?(): void;
  onPrepared?(): void;
  summary?: ReactNode;
  className?: string;
}) {
  const { progress, error, start } = useProviderPreparation(
    prepare,
    provider,
    name,
    onPrepared,
  );
  const {
    method,
    setMethod,
    apiKey,
    setApiKey,
    connectionStatus,
    connectionError,
    pending,
    stop,
    connectNow,
  } = useProviderConnection({
    prepare: start,
    provider,
    name,
    connect,
    onConnected,
  });
  return (
    <details
      className={cn('text-caption text-foreground-muted', className)}
      onToggle={(event) => {
        if (event.currentTarget.open) void start();
        else stop();
      }}
    >
      <summary className='cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'>
        {summary ?? `Connect ${name}`}
      </summary>
      <div className='mt-2 flex flex-col gap-3'>
        {connect ? (
          <>
            <fieldset className='grid grid-cols-2 gap-2' disabled={pending}>
              <legend className='mb-2'>Connection method</legend>
              <label className='flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--panel-border)] p-3 text-label text-foreground has-[:checked]:border-foreground has-[:checked]:bg-app-control'>
                <input
                  type='radio'
                  className='accent-foreground'
                  name={`connection-${provider}`}
                  checked={method === 'subscription'}
                  onChange={() => {
                    setMethod('subscription');
                  }}
                />
                Subscription
              </label>
              <label className='flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--panel-border)] p-3 text-label text-foreground has-[:checked]:border-foreground has-[:checked]:bg-app-control'>
                <input
                  type='radio'
                  className='accent-foreground'
                  name={`connection-${provider}`}
                  checked={method === 'api'}
                  onChange={() => {
                    setMethod('api');
                  }}
                />
                Direct API
              </label>
            </fieldset>
            {method === 'api' ? (
              <label className='flex flex-col gap-2'>
                {provider === 'claude' ? 'Anthropic API key' : 'OpenAI API key'}
                <input
                  className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-label text-foreground outline-none focus:border-primary disabled:opacity-50'
                  type='password'
                  autoComplete='off'
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  disabled={pending}
                />
              </label>
            ) : null}
            <Button
              variant='primary'
              disabled={pending || (method === 'api' && !apiKey.trim())}
              onClick={() => void connectNow()}
            >
              {method === 'api'
                ? 'Connect with API'
                : 'Connect with subscription'}
            </Button>
            {connectionStatus ? <p role='status'>{connectionStatus}</p> : null}
            {connectionError ? <p role='alert'>{connectionError}</p> : null}
          </>
        ) : null}
        {progress?.phase === 'starting' ? (
          <>
            <p role='status'>Starting {name} download…</p>
            <progress
              aria-label={`Preparing ${name}`}
              className={progressClassName}
            />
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
              className={progressClassName}
            />
          </>
        ) : null}
        {progress?.phase === 'verifying' ? (
          <>
            <p role='status'>Verifying {name}…</p>
            <progress
              aria-label={`Verifying ${name}`}
              className={progressClassName}
            />
          </>
        ) : null}
        {progress?.phase === 'ready' && !connectionStatus ? (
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
