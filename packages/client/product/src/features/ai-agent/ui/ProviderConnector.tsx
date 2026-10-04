import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { LocalAiHost, ManagedProvider } from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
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
  const [method, setMethod] = useState<'subscription' | 'api'>('subscription');
  const [apiKey, setApiKey] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useMountEffect(() => () => active.current?.abort());
  const stop = () => {
    active.current?.abort();
    active.current = null;
    setConnectionStatus(null);
    setApiKey('');
  };
  const connectNow = async () => {
    if (!connect || provider !== 'codex' || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const request =
      method === 'api'
        ? { action: 'start' as const, method, apiKey }
        : { action: 'start' as const, method };
    setApiKey('');
    setConnectionError(null);
    setConnectionStatus(`Preparing ${name} connection…`);
    try {
      if (!(await start())) {
        if (!controller.signal.aborted) setConnectionStatus(null);
        return;
      }
      if (controller.signal.aborted) return;
      setConnectionStatus(
        method === 'subscription'
          ? 'Complete Codex sign-in in your browser…'
          : 'Connecting Codex API…',
      );
      const result = await connect('codex', request, controller.signal);
      if (!controller.signal.aborted && result.phase === 'connected') {
        setConnectionStatus(
          `Codex connected with ${result.method === 'api' ? 'API' : 'subscription'}${result.accountLabel ? ` (${result.accountLabel})` : ''}.`,
        );
        onConnected?.();
      }
    } catch {
      if (!controller.signal.aborted) {
        setConnectionStatus(null);
        setConnectionError(
          'Couldn’t connect Codex. Check your account and try again.',
        );
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  };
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
        {connect && provider === 'codex' ? (
          <>
            <fieldset className='flex gap-2' disabled={active.current !== null}>
              <legend>Connection method</legend>
              <label>
                <input
                  type='radio'
                  name={`connection-${provider}`}
                  checked={method === 'subscription'}
                  onChange={() => {
                    setMethod('subscription');
                    setConnectionStatus(null);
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
                    setConnectionStatus(null);
                  }}
                />
                Direct API
              </label>
            </fieldset>
            {method === 'api' ? (
              <label>
                OpenAI API key
                <input
                  className='w-full'
                  type='password'
                  autoComplete='off'
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  disabled={active.current !== null}
                />
              </label>
            ) : null}
            <Button
              variant='ghost'
              disabled={
                active.current !== null || (method === 'api' && !apiKey.trim())
              }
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
