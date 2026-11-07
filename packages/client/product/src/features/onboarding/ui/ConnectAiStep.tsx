import { Check } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { getClientHost, type LocalAiHost } from '@/platform';
import {
  PROVIDER_CONNECTORS,
  type ProviderConnectorDefinition,
} from '@/features/ai-agent/connectors/catalog/definitions';
import { AiProviderLogo } from '@/features/ai-agent/connectors/ui/AiProviderLogo';
import { useProviderConnection } from '@/features/ai-agent/connectors/core/hooks/useProviderConnection';
import { useProviderPreparation } from '@/features/ai-agent/connectors/core/hooks/useProviderPreparation';
import { useProviderReadiness } from '@/features/ai-agent/connectors/core/hooks/useProviderReadiness';

/** Claude Code first, as designed; the catalog owns which providers exist. */
const ORDER: readonly ProviderConnectorDefinition['provider'][] = [
  'claude',
  'codex',
];

/** The device agents the user can connect here, signing in through their own browser. */
export function ConnectAiProviders() {
  const localAi = getClientHost().localAi;
  const { readinessOf, refetch } = useProviderReadiness();
  if (!localAi?.prepareProvider || !localAi.connectProvider) return null;
  const providers = [...PROVIDER_CONNECTORS].sort(
    (a, b) => ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider),
  );
  return (
    <ul
      aria-label='AI providers'
      className='w-full overflow-hidden rounded-[12px] bg-[var(--onboarding-surface)] shadow-[var(--onboarding-shadow)]'
    >
      {providers.map((definition, index) => (
        <li
          key={definition.provider}
          className={cn(
            index > 0 && 'border-t border-[var(--onboarding-border-subtle)]',
          )}
        >
          <ProviderRow
            definition={definition}
            ready={readinessOf(definition.adapterId) === 'ready'}
            prepare={localAi.prepareProvider!}
            connect={localAi.connectProvider!}
            onChanged={() => void refetch()}
          />
        </li>
      ))}
    </ul>
  );
}

function ProviderRow({
  definition,
  ready,
  prepare,
  connect,
  onChanged,
}: {
  readonly definition: ProviderConnectorDefinition;
  readonly ready: boolean;
  readonly prepare: NonNullable<LocalAiHost['prepareProvider']>;
  readonly connect: NonNullable<LocalAiHost['connectProvider']>;
  readonly onChanged: () => void;
}) {
  const { provider, name, company, defaultMethod } = definition;
  const preparation = useProviderPreparation(
    prepare,
    provider,
    name,
    onChanged,
  );
  const connection = useProviderConnection({
    provider,
    name,
    defaultMethod,
    prepare: preparation.start,
    connect,
    onConnected: onChanged,
  });
  const error = connection.connectionError ?? preparation.error;
  return (
    <div className='flex flex-col gap-2 p-4'>
      <div className='flex items-center gap-3'>
        <span className='flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--onboarding-chip)] text-[var(--onboarding-text)]'>
          <AiProviderLogo provider={provider} className='size-5' />
        </span>
        <span className='flex min-w-0 flex-1 flex-col'>
          <span className='truncate text-[13px] leading-[18px] font-medium text-[var(--onboarding-text)]'>
            {name}
          </span>
          <span className='truncate text-[12px] leading-4 text-[var(--onboarding-text-tertiary)]'>
            {connection.pending && connection.connectionStatus
              ? connection.connectionStatus
              : company}
          </span>
        </span>
        <button
          type='button'
          disabled={ready || connection.pending}
          aria-label={ready ? `${name} connected` : `Connect ${name}`}
          onClick={() => void connection.connectNow()}
          className={cn(
            'flex h-7 shrink-0 items-center justify-center gap-1 rounded-[6px] bg-[var(--onboarding-chip)] text-[12px] leading-4 font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)]',
            ready
              ? 'pr-3 pl-2.5 text-[var(--onboarding-text-secondary)]'
              : 'px-3 text-[var(--onboarding-text)] disabled:opacity-50',
          )}
        >
          {ready ? (
            <>
              <Check aria-hidden='true' className='size-3.5' />
              Connected
            </>
          ) : connection.pending ? (
            'Connecting…'
          ) : (
            'Connect'
          )}
        </button>
      </div>
      {error ? (
        <p role='alert' className='text-[12px] leading-4 text-[var(--danger)]'>
          {error}
        </p>
      ) : null}
    </div>
  );
}
