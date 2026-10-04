import type { LocalAiHost, ManagedProvider } from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProviderConnection } from '../core/hooks/useProviderConnection';
import { useProviderPreparation } from '../core/hooks/useProviderPreparation';

export function ProviderConnector({
  prepare,
  provider,
  name,
  connect,
  onConnected,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  provider: ManagedProvider;
  name: string;
  connect?: LocalAiHost['connectProvider'];
  onConnected?(): void;
}) {
  const { progress, error, start } = useProviderPreparation(
    prepare,
    provider,
    name,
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
      className='text-caption text-foreground-muted'
      onToggle={(event) => {
        if (event.currentTarget.open) void start();
        else stop();
      }}
    >
      <summary className='cursor-pointer'>Connect {name}</summary>
      <div className='mt-2 flex max-w-56 flex-col gap-2'>
        {connect ? (
          <>
            <fieldset className='flex gap-2' disabled={pending}>
              <legend>Connection method</legend>
              <label>
                <input
                  type='radio'
                  name={`connection-${provider}`}
                  checked={method === 'subscription'}
                  onChange={() => {
                    setMethod('subscription');
                  }}
                />
                Subscription
              </label>
              <label>
                <input
                  type='radio'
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
              <label>
                {provider === 'claude' ? 'Anthropic API key' : 'OpenAI API key'}
                <input
                  className='w-full'
                  type='password'
                  autoComplete='off'
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  disabled={pending}
                />
              </label>
            ) : null}
            <Button
              variant='ghost'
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
