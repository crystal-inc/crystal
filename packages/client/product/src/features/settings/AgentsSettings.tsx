import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import { PROVIDER_CONNECTORS } from '@/features/ai-agent/connectors/catalog/definitions';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { getClientHost, type LocalAiHost } from '@/platform';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import { SettingsGroup } from './components/SettingsGroup';

export function AgentsSettings() {
  const localAi = getClientHost().localAi;
  if (!localAi?.prepareProvider || !localAi.connectProvider) {
    return (
      <SettingsGroup>
        <div className='flex flex-col gap-2 px-6 py-5'>
          <h2 className='text-label font-medium text-foreground'>
            Agents are available on desktop
          </h2>
          <p className='text-label text-foreground-muted'>
            Use Codex and Claude Code in Crystal for macOS with your
            subscription or API account.
          </p>
        </div>
      </SettingsGroup>
    );
  }
  return (
    <ManagedAgentsSettings
      prepare={localAi.prepareProvider}
      connect={localAi.connectProvider}
    />
  );
}

function ManagedAgentsSettings({
  prepare,
  connect,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  connect: NonNullable<LocalAiHost['connectProvider']>;
}) {
  const { data, error, refetch, isFetching } = useAgentModels();
  const unavailable =
    !!error ||
    !!data?.diagnostics.some(
      (diagnostic) => diagnostic.code === 'agent.device-disconnected',
    );
  return (
    <div className='flex flex-col gap-4'>
      <p className='text-label text-foreground-muted'>
        Connect your accounts to use agents in Crystal.
      </p>
      {unavailable ? (
        <InlineNotice appearance='surface'
          severity='error'
          action={{ label: 'Try again', onClick: () => void refetch() }}
        >
          Couldn&apos;t reach your agents. Try again in a moment.
        </InlineNotice>
      ) : null}
      <SettingsGroup>
        {PROVIDER_CONNECTORS.map((definition) => {
          const { provider, name, company, adapterId } = definition;
          const ready = Boolean(
            !unavailable &&
            data?.models.some(
              (model) =>
                model.executionLocation === 'device' &&
                model.id.startsWith(`device:${adapterId}:`) &&
                model.availability === 'available',
            ),
          );
          let status = 'Setup needed';
          if (unavailable) status = 'Unavailable';
          else if (
            !data ||
            (isFetching &&
              !data.models.some((model) =>
                model.id.startsWith(`device:${adapterId}:`),
              ))
          )
            status = 'Checking…';
          else if (ready) status = 'Ready';
          return (
            <ProviderConnector
              key={provider}
              prepare={prepare}
              connect={connect}
              definition={definition}
              onConnected={() => void refetch()}
              onPrepared={() => void refetch()}
              className='relative after:absolute after:bottom-0 after:left-6 after:right-6 after:h-px after:bg-[var(--panel-separator)] last:after:hidden [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>div]:mx-6 [&>div]:mb-6 [&>div]:max-w-[380px]'
              summary={
                <div className='flex flex-wrap items-center justify-between gap-4 px-6 py-5'>
                  <div>
                    <h2 className='text-label font-medium text-foreground'>
                      {name}
                    </h2>
                    <p className='mt-1 text-caption text-foreground-muted'>
                      {company}
                    </p>
                  </div>
                  <div className='flex items-center gap-4'>
                    <span
                      role='status'
                      className='flex items-center gap-1.5 text-caption'
                    >
                      <span
                        aria-hidden='true'
                        className={cn(
                          'size-1.5 rounded-full',
                          ready
                            ? 'bg-[var(--success)]'
                            : 'bg-foreground-muted/40',
                        )}
                      />
                      {status}
                    </span>
                    <span className='rounded-md bg-[var(--panel-input-bg)] px-3 py-1.5 text-label font-medium text-foreground'>
                      {ready ? 'Change connection' : 'Connect'}
                    </span>
                  </div>
                </div>
              }
            />
          );
        })}
      </SettingsGroup>
    </div>
  );
}
