import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import { PROVIDER_CONNECTORS } from '@/features/ai-agent/connectors/catalog/definitions';
import {
  useProviderReadiness,
  type ProviderReadiness,
} from '@/features/ai-agent/connectors/core/hooks/useProviderReadiness';
import { getClientHost, type LocalAiHost } from '@/platform';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { AiProviderLogo } from '@/features/ai-agent/connectors/ui/AiProviderLogo';
import { AppMark } from './components/AppMark';
import { SettingsGroup, SettingsSection } from './components/SettingsGroup';

const READINESS_LABEL: Record<ProviderReadiness, string> = {
  ready: 'Ready',
  'setup-needed': 'Setup needed',
  checking: 'Checking…',
  unavailable: 'Unavailable',
};

/** The status pill's tone: `color.success.*`, `color.warning.*`, or the quiet well. */
const READINESS_TONE: Record<ProviderReadiness, string> = {
  ready: 'bg-[var(--dashboard-success-bg)] text-[var(--dashboard-success)]',
  'setup-needed':
    'bg-[var(--dashboard-warning-bg)] text-[var(--dashboard-warning)]',
  checking: 'bg-[var(--dashboard-well)] text-[var(--dashboard-text-tertiary)]',
  unavailable:
    'bg-[var(--dashboard-well)] text-[var(--dashboard-text-tertiary)]',
};

export function AgentsSettings() {
  const localAi = getClientHost().localAi;
  if (!localAi?.prepareProvider || !localAi.connectProvider) {
    return (
      <SettingsSection title='Agents'>
        <SettingsGroup>
          <div className='flex flex-col gap-0.5 py-4'>
            <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
              Agents are available on desktop
            </h2>
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              Use Codex and Claude Code in Crystal for macOS with your
              subscription or API account.
            </p>
          </div>
        </SettingsGroup>
      </SettingsSection>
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
  const { unavailable, readinessOf, refetch } = useProviderReadiness();
  return (
    <SettingsSection
      title='Agents'
      description='Agents run on your Mac with your own account. Connect them to use them in Crystal.'
    >
      {unavailable ? (
        <ModelCatalogErrorToast onReload={() => void refetch()} />
      ) : null}
      <SettingsGroup>
        {PROVIDER_CONNECTORS.map((definition) => {
          const { provider, name, company, adapterId } = definition;
          const readiness = readinessOf(adapterId);
          const ready = readiness === 'ready';
          return (
            <ProviderConnector
              key={provider}
              prepare={prepare}
              connect={connect}
              definition={definition}
              disabled={unavailable}
              onConnected={() => void refetch()}
              onPrepared={() => void refetch()}
              className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0 [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>div]:mb-5 [&>div]:max-w-[380px]'
              summary={
                <div className='flex flex-wrap items-center justify-between gap-4 py-4'>
                  <div className='flex min-w-0 items-center gap-3'>
                    <AppMark>
                      <AiProviderLogo provider={provider} className='size-4' />
                    </AppMark>
                    <div className='flex min-w-0 flex-col gap-0.5'>
                      <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
                        {name}
                      </h2>
                      <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
                        {company}
                      </p>
                    </div>
                  </div>
                  <div className='flex items-center gap-3'>
                    <span
                      role='status'
                      className={cn(
                        'flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[11px] font-medium leading-4',
                        READINESS_TONE[readiness],
                      )}
                    >
                      <span
                        aria-hidden='true'
                        className='size-1.5 rounded-full bg-current'
                      />
                      {READINESS_LABEL[readiness]}
                    </span>
                    <span
                      aria-disabled={unavailable || undefined}
                      className={cn(
                        SURFACE_BUTTON_CLASS,
                        unavailable && 'opacity-50',
                      )}
                      style={SURFACE_BUTTON_STYLE}
                    >
                      {ready ? 'Change connection' : 'Connect'}
                    </span>
                  </div>
                </div>
              }
            />
          );
        })}
      </SettingsGroup>
    </SettingsSection>
  );
}
