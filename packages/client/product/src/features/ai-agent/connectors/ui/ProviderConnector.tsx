import type { AcpAgentId, ManagedProvider } from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import type { ProviderConnectorDefinition } from '../catalog/definitions';
import { TerminalLoginNotice } from '../../ui/TerminalLoginNotice';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useProviderConnection } from '../core/hooks/useProviderConnection';
import type { useProviderPreparation } from '../core/hooks/useProviderPreparation';
import {
  DashboardDialog,
  DASHBOARD_DIALOG_BACKDROP_CLASS,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { LoadingSpinner } from '@/shared/components/LoadingSpinner';

const progressClassName =
  'block h-1.5 w-full overflow-hidden rounded-full border-0 bg-foreground/10 text-foreground appearance-none [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-foreground/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-foreground [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-foreground';

export type ConnectorMode = 'install' | 'setup' | 'change';

/**
 * One device agent's connection panel: its download, then the sign-in methods it offers. A native
 * provider connects through `connect`; an ACP agent through `connectAgent`.
 */
export function ProviderConnector<
  Provider extends ManagedProvider | AcpAgentId = ManagedProvider,
  Method extends string = 'subscription' | 'api',
>({
  preparation,
  definition,
  connect,
  connectAgent,
  terminalCommand,
  unavailableMessage,
  onConnected,
  installing,
  checkingCatalog = false,
  mode,
  onClose,
  initialMethod,
}: {
  preparation: ReturnType<typeof useProviderPreparation>;
  definition: ProviderConnectorDefinition<Provider, Method>;
  connect?: LocalAiHost['connectProvider'];
  connectAgent?: LocalAiHost['connectAgent'];
  /** The agent signs in only in a terminal: the panel shows this command instead of methods. */
  terminalCommand?: string;
  /** The agent's own words for why it cannot run, shown as an error line. */
  unavailableMessage?: string;
  onConnected?(): void | Promise<void>;
  installing: boolean;
  checkingCatalog?: boolean;
  mode: ConnectorMode | null;
  onClose(): void;
  /** The last sign-in method offered first to a signed-out user. */
  initialMethod?: Method;
}) {
  const { provider, name, apiKeyLabel, methods } = definition;
  const keyMethod = methods.find((option) => option.takesApiKey);
  const { byStage, start } = preparation;
  // A working connection already has a bound agent and a catalog of methods.
  const progress = mode === 'change' ? null : preparation.progress;
  const error = mode === 'change' ? null : preparation.error;
  const {
    method,
    setMethod,
    apiKey,
    setApiKey,
    canConnect,
    connectionStatus,
    connectionError,
    pending,
    stop,
    resetMethod,
    connectNow,
  } = useProviderConnection({
    provider,
    name,
    defaultMethod: initialMethod ?? definition.defaultMethod,
    apiKeyMethod: keyMethod?.id ?? null,
    connect,
    connectAgent,
    async onConnected(signal) {
      await onConnected?.();
      if (!signal.aborted) close();
    },
  });
  function close() {
    stop();
    if (initialMethod) resetMethod();
    onClose();
  }
  if (!mode) return null;
  const checking =
    progress?.phase === 'starting' ||
    (progress?.phase === 'ready' && checkingCatalog);
  const prepared =
    mode === 'change' ||
    (!checking && progress?.phase === 'ready' && !installing);
  const hasConnectionForm = methods.length > 0 && (connect || connectAgent);

  return (
    <DashboardDialog
      backdropClassName={DASHBOARD_DIALOG_BACKDROP_CLASS}
      title={`Connect ${name}`}
      onClose={close}
      className='h-[min(360px,calc(100dvh-32px))]'
    >
      <div className='relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto text-caption text-foreground-muted'>
        {!checking && unavailableMessage ? (
          <InlineNotice appearance='plain' severity='error'>
            {unavailableMessage}
          </InlineNotice>
        ) : null}
        {prepared && terminalCommand ? (
          <TerminalLoginNotice command={terminalCommand} />
        ) : prepared && hasConnectionForm ? (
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
              disabled={pending || !canConnect}
              onClick={() => void connectNow()}
            >
              {methods.find((option) => option.id === method)?.connectLabel}
            </Button>
            {pending && !connectionStatus ? (
              <CheckingAgent name={name} />
            ) : null}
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
        ) : progress?.phase === 'ready' && !checking && !unavailableMessage ? (
          <p>No connection options available.</p>
        ) : null}
        {progress && (
          <PreparationStatus
            progress={progress}
            name={name}
            byStage={byStage}
            installRequested={mode === 'install'}
            checking={checking}
          />
        )}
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
    </DashboardDialog>
  );
}

function PreparationStatus({
  progress,
  name,
  byStage,
  installRequested,
  checking,
}: {
  progress: NonNullable<ReturnType<typeof useProviderPreparation>['progress']>;
  name: string;
  byStage: boolean;
  installRequested: boolean;
  checking: boolean;
}) {
  // Without a byte total, count completed steps: prepare, install, verify, check sign-in.
  switch (progress.phase) {
    case 'starting':
      if (installRequested)
        return <PreparationBar label={`Preparing ${name}`} percent={0} />;
      break;
    case 'downloading':
      return (
        <PreparationBar
          label={`Downloading ${name}`}
          percent={Math.floor(
            (progress.receivedBytes / progress.totalBytes) * 100,
          )}
        />
      );
    case 'installing':
      return <PreparationBar label={`Installing ${name}`} percent={25} />;
    case 'verifying':
      return (
        <PreparationBar
          label={`Verifying ${name}`}
          percent={byStage ? 50 : undefined}
        />
      );
    case 'ready':
      if (!checking) return null;
      if (byStage)
        return (
          <PreparationBar label={`Checking ${name}`} percent={75}>
            <CheckingAgent name={name} />
          </PreparationBar>
        );
  }
  return <CheckingAgent name={name} />;
}

function CheckingAgent({ name }: { name: string }) {
  return (
    <span role='status' className='m-auto flex items-center'>
      <LoadingSpinner size={16} aria-hidden='true' />
      <span className='sr-only'>Checking {name}…</span>
    </span>
  );
}

function PreparationBar({
  label,
  percent,
  children,
}: {
  children?: React.ReactNode;
  label: string;
  percent?: number;
}) {
  return (
    <div className='m-auto flex w-full max-w-64 flex-col gap-2'>
      <div className='flex items-center justify-between gap-2'>
        {children ?? <span role='status'>{label}…</span>}
        {percent !== undefined ? (
          <span aria-hidden='true' className='text-foreground tabular-nums'>
            {percent}%
          </span>
        ) : null}
      </div>
      <progress
        aria-label={label}
        aria-valuenow={percent}
        value={percent}
        max={100}
        className={progressClassName}
      />
    </div>
  );
}
