import { ProviderConnector } from '@/features/ai-agent/ui/ProviderConnector';
import { useAvailableAgentModels } from '@/features/ai-agent/queries/useAvailableAgentModels';
import {
  getClientHost,
  type LocalAiHost,
  type ManagedProvider,
} from '@/platform';
import { Button } from '@repo/ui-kit/buttons/Button';
import { cn } from '@repo/ui-kit/utils/cn';
import { SettingsGroup } from './components/SettingsGroup';

const AGENTS: readonly {
  provider: ManagedProvider;
  name: string;
  company: string;
  adapterId: 'codex-cli' | 'claude-code-cli';
}[] = [
  {
    provider: 'codex',
    name: 'Codex',
    company: 'OpenAI',
    adapterId: 'codex-cli',
  },
  {
    provider: 'claude',
    name: 'Claude Code',
    company: 'Anthropic',
    adapterId: 'claude-code-cli',
  },
];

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
  const { data, error, refetch } = useAvailableAgentModels();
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
        <div className='flex items-center gap-3'>
          <p role='alert' className='text-label text-foreground-muted'>
            Couldn&apos;t reach your agents. Try again in a moment.
          </p>
          <Button onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : null}
      <SettingsGroup>
        {AGENTS.map(({ provider, name, company, adapterId }) => {
          const ready = Boolean(
            !unavailable &&
            data?.models.some(
              (model) =>
                model.executionLocation === 'device' &&
                model.deviceModel?.adapterId === adapterId &&
                model.availability === 'available',
            ),
          );
          let status = 'Setup needed';
          if (unavailable) status = 'Unavailable';
          else if (!data) status = 'Checking…';
          else if (ready) status = 'Ready';
          return (
            <ProviderConnector
              key={provider}
              prepare={prepare}
              connect={connect}
              provider={provider}
              name={name}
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
                          ready ? 'bg-emerald-500' : 'bg-foreground-muted/40',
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
