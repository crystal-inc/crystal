import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import { ProviderConnector } from './ProviderConnector';
import { Select } from '@repo/ui-kit/inputs/Select';

function unavailableReasonMessage(
  reason: AgentModelSummary['unavailableReason'],
): string {
  switch (reason) {
    case 'agent.executable-missing':
      return 'Zainstaluj CLI tego dostawcy na tym urządzeniu.';
    case 'agent.provider-not-authenticated':
      return 'Zaloguj się w lokalnym CLI tego dostawcy.';
    case 'agent.unsupported-version':
      return 'Zaktualizuj lokalne CLI tego dostawcy.';
    case 'agent.device-required':
      return 'Lokalne AI wymaga aplikacji Crystal na macOS.';
    case 'agent.device-disconnected':
      return 'To urządzenie jest teraz rozłączone.';
    case 'agent.continuation-unavailable':
      return 'Tej rozmowy nie można kontynuować na tym urządzeniu.';
    default:
      return 'Ten model jest obecnie niedostępny.';
  }
}

function availabilityMessage(
  model: AgentModelSummary | undefined,
): string | null {
  if (!model)
    return 'Ten model nie jest już dostępny. Rozpocznij nową rozmowę.';
  return model.availability === 'available'
    ? null
    : unavailableReasonMessage(model.unavailableReason);
}

export function AiModelSelect({
  models,
  value,
  onChange,
  disabled = false,
  diagnostics = [],
  allowedModelIds,
  prepareProvider,
  connectProvider,
  onProviderConnected,
}: {
  models: readonly AgentModelSummary[];
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
  prepareProvider?: LocalAiHost['prepareProvider'];
  connectProvider?: LocalAiHost['connectProvider'];
  onProviderConnected?(): void;
}) {
  const selectable = models.filter(
    (model) =>
      model.availability === 'available' &&
      (allowedModelIds === undefined || allowedModelIds.includes(model.id)),
  );
  const local = selectable.filter(
    (model) => model.executionLocation === 'device',
  );
  const crystal = selectable.filter(
    (model) => model.executionLocation === 'crystal',
  );
  const localExpected =
    models.some((model) => model.executionLocation === 'device') ||
    diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'agent.device-required' ||
        diagnostic.code === 'agent.device-disconnected',
    );
  const options = [
    ...(localExpected
      ? [
          {
            label: 'Na tym urządzeniu',
            options: local.map((model) => ({
              value: model.id,
              label: model.displayName,
            })),
          },
        ]
      : []),
    ...(crystal.length
      ? [
          {
            label: 'AI Crystal',
            options: crystal.map((model) => ({
              value: model.id,
              label: model.displayName,
            })),
          },
        ]
      : []),
  ];
  const selected = models.find((model) => model.id === value);
  const notice = [
    ...new Set(
      [
        ...(value === '' ? [] : [availabilityMessage(selected)]),
        ...diagnostics.map((diagnostic) =>
          unavailableReasonMessage(diagnostic.code),
        ),
      ].filter((message): message is string => message !== null),
    ),
  ].join(' ');
  return (
    <div className='min-w-0'>
      {prepareProvider ? (
        <>
          <ProviderConnector
            prepare={prepareProvider}
            provider='codex'
            name='Codex'
            connect={connectProvider}
            onConnected={onProviderConnected}
            onPrepared={onProviderConnected}
          />
          <ProviderConnector
            prepare={prepareProvider}
            provider='claude'
            name='Claude Code'
            connect={connectProvider}
            onConnected={onProviderConnected}
            onPrepared={onProviderConnected}
          />
        </>
      ) : null}
      <Select
        aria-label='AI model'
        value={value}
        onChange={(next) => {
          if (selectable.some((model) => model.id === next)) onChange(next);
        }}
        options={options}
        disabled={disabled || selectable.length === 0}
        placeholder={
          value === ''
            ? 'Wybierz model'
            : (selected?.displayName ?? 'Model niedostępny')
        }
        appearance='plain'
        menuSurface='floating'
        menuMinWidth={280}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
      />
      {notice ? (
        <p
          role='status'
          className='max-w-56 text-caption text-foreground-muted'
        >
          {notice}
        </p>
      ) : null}
    </div>
  );
}
