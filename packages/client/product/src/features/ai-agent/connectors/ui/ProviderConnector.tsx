import {
  AGENT_API_KEY,
  type AcpAgentId,
  type ManagedProvider,
} from '@repo/api-contracts';
import type { LocalAiHost, ProviderPreparationProgress } from '@/platform';
import type { ProviderConnectorDefinition } from '../catalog/definitions';
import { TerminalFix } from '../../ui/TerminalFix';
import { isAcpAgentId } from '../../domain/deviceAgents';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useProviderConnection } from '../core/hooks/useProviderConnection';
import { useProviderPreparation } from '../core/hooks/useProviderPreparation';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

const progressClassName =
  'block h-1.5 w-full overflow-hidden rounded-full border-0 bg-foreground/10 text-foreground appearance-none [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-foreground/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-foreground [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-foreground';

/** Whether a typed key is one the helper could store; native keys only need to exist. */
function keyIsUsable(provider: ManagedProvider | AcpAgentId, apiKey: string) {
  const key = apiKey.trim();
  return isAcpAgentId(provider)
    ? key.length >= AGENT_API_KEY.minLength &&
        key.length <= AGENT_API_KEY.maxLength &&
        AGENT_API_KEY.pattern.test(key)
    : key.length > 0;
}

/**
 * One device agent's connection panel: its download, then the sign-in methods it offers. A native
 * provider connects through `connect`; an ACP agent through `connectAgent`.
 */
export function ProviderConnector<
  Provider extends ManagedProvider | AcpAgentId = ManagedProvider,
  Method extends string = 'subscription' | 'api',
>({
  prepare,
  definition,
  connect,
  connectAgent,
  terminalCommand,
  unavailableMessage,
  onConnected,
  onPrepared,
  summary,
  disabled = false,
  className,
  open,
  onOpenChange,
  initialMethod,
  onSummaryClick,
  summaryBusy = false,
}: {
  prepare: (
    provider: Provider,
    onProgress: (progress: ProviderPreparationProgress) => void,
  ) => Promise<void>;
  definition: ProviderConnectorDefinition<Provider, Method>;
  connect?: LocalAiHost['connectProvider'];
  connectAgent?: LocalAiHost['connectAgent'];
  /** The agent signs in only in a terminal: the panel shows this command instead of methods. */
  terminalCommand?: string;
  /** The agent's own words for why it cannot run, shown as an error line. */
  unavailableMessage?: string;
  onConnected?(): void;
  onPrepared?(): void;
  summary?: ReactNode;
  /** Agents can't be reached: the row shows, but nothing opens. */
  disabled?: boolean;
  className?: string;
  /** Controls whether the row is expanded; left out, the row opens and closes on its own. */
  open?: boolean;
  /** The row was expanded or collapsed, by the user or through `open`. */
  onOpenChange?(open: boolean): void;
  /** The connection method chosen until the user picks one; forgotten when the row closes. */
  initialMethod?: Method;
  /** Runs when the row's summary is activated (click, Enter, Space); `preventDefault` keeps it from toggling. */
  onSummaryClick?(event: MouseEvent<HTMLElement>): void;
  /** The summary's action is running: it is marked `aria-disabled`. */
  summaryBusy?: boolean;
}) {
  const { provider, name, apiKeyLabel, methods } = definition;
  const keyMethod = methods.find((option) => option.takesApiKey);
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
    resetMethod,
    connectNow,
  } = useProviderConnection({
    prepare: start,
    provider,
    name,
    defaultMethod: initialMethod ?? definition.defaultMethod,
    apiKeyMethod: keyMethod?.id ?? null,
    connect,
    connectAgent,
    onConnected,
  });
  if (disabled)
    return (
      <div className={cn('text-caption text-foreground-muted', className)}>
        {summary ?? `Connect ${name}`}
      </div>
    );
  return (
    <details
      className={cn('text-caption text-foreground-muted', className)}
      open={open}
      onToggle={(event) => {
        const expanded = event.currentTarget.open;
        onOpenChange?.(expanded);
        if (expanded) {
          void start();
        } else {
          stop();
          // A row opened with a method chosen for it starts there again; others keep the pick.
          if (initialMethod) resetMethod();
        }
      }}
    >
      <summary
        onClick={onSummaryClick}
        aria-disabled={summaryBusy || undefined}
        className='cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
      >
        {summary ?? `Connect ${name}`}
      </summary>
      <div className='mt-2 flex flex-col gap-3'>
        {unavailableMessage ? (
          <InlineNotice appearance='plain' severity='error'>
            {unavailableMessage}
          </InlineNotice>
        ) : null}
        {terminalCommand ? (
          <div className='command-chip-on-dashboard'>
            <InlineNotice appearance='plain' severity='info'>
              <TerminalFix command={terminalCommand} />
            </InlineNotice>
          </div>
        ) : connect || (connectAgent && methods.length > 0) ? (
          <>
            <fieldset className='grid grid-cols-2 gap-2' disabled={pending}>
              <legend className='mb-2'>Connection method</legend>
              {methods.map((option) => (
                <label
                  key={option.id}
                  className='flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--panel-border)] p-3 text-label text-foreground has-[:checked]:border-foreground has-[:checked]:bg-app-control'
                >
                  <input
                    type='radio'
                    className='accent-foreground'
                    name={`connection-${provider}`}
                    checked={method === option.id}
                    onChange={() => {
                      setMethod(option.id);
                    }}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            {method === keyMethod?.id ? (
              <label className='flex flex-col gap-2'>
                {apiKeyLabel}
                <input
                  className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-label text-foreground outline-none focus:border-foreground disabled:opacity-50'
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
              disabled={
                pending ||
                (method === keyMethod?.id && !keyIsUsable(provider, apiKey))
              }
              onClick={() => void connectNow()}
            >
              {methods.find((option) => option.id === method)?.connectLabel}
            </Button>
            {connectionStatus ? (
              <InlineNotice appearance='plain' severity='info'>
                {connectionStatus}
              </InlineNotice>
            ) : null}
            {connectionError ? (
              <InlineNotice appearance='plain' severity='error'>
                {connectionError}
              </InlineNotice>
            ) : null}
          </>
        ) : null}
        {progress?.phase === 'starting' ? (
          <>
            <InlineNotice appearance='plain' severity='info'>
              Starting {name} download…
            </InlineNotice>
            <progress
              aria-label={`Preparing ${name}`}
              className={progressClassName}
            />
          </>
        ) : null}
        {progress?.phase === 'downloading' ? (
          <>
            <InlineNotice appearance='plain' severity='info'>
              Downloading {name}…
            </InlineNotice>
            <progress
              aria-label={`Downloading ${name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.floor(
                (progress.receivedBytes / progress.totalBytes) * 100,
              )}
              value={progress.receivedBytes}
              max={progress.totalBytes}
              className={progressClassName}
            />
            <span aria-hidden='true'>
              {Math.floor((progress.receivedBytes / progress.totalBytes) * 100)}
              %
            </span>
          </>
        ) : null}
        {progress?.phase === 'verifying' ? (
          <>
            <InlineNotice appearance='plain' severity='info'>
              Verifying {name}…
            </InlineNotice>
            <progress
              aria-label={`Verifying ${name}`}
              className={progressClassName}
            />
          </>
        ) : null}
        {progress?.phase === 'ready' && !connectionStatus ? (
          <InlineNotice appearance='plain' severity='info'>
            {name} is installed.
          </InlineNotice>
        ) : null}
        {error ? (
          <InlineNotice
            appearance='plain'
            severity='error'
            action={{ label: 'Try again', onClick: () => void start() }}
          >
            {error}
          </InlineNotice>
        ) : null}
      </div>
    </details>
  );
}
