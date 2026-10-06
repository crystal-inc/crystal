import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import { ProviderConnector } from '../connectors/ui/ProviderConnector';
import { PROVIDER_CONNECTORS } from '../connectors/catalog/definitions';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  localModelsExpected,
  localModelsNote,
} from '@/features/ai-agent/domain/aiNotices';

/**
 * The model picker. It only PICKS: whether the chosen model can run, and
 * anything else worth saying about availability, is a notice the composer
 * shows (`composerNotices`). The one diagnostic that lives here is the note
 * under an empty "on this device" group, because it only matters to someone
 * looking for a local model.
 */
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
  const toOption = (model: AgentModelSummary) => ({
    value: model.id,
    label: model.displayName,
  });
  const local = selectable.filter(
    (model) => model.executionLocation === 'device',
  );
  const crystal = selectable.filter(
    (model) => model.executionLocation === 'crystal',
  );
  const localNote =
    local.length === 0 ? localModelsNote(models, diagnostics) : null;
  const options = [
    ...(localModelsExpected(models, diagnostics)
      ? [
          {
            label: 'On this device',
            options: local.map(toOption),
            ...(localNote ? { note: localNote } : {}),
          },
        ]
      : []),
    ...(crystal.length
      ? [{ label: 'AI Crystal', options: crystal.map(toOption) }]
      : []),
  ];
  const selected = models.find((model) => model.id === value);
  return (
    <div className='min-w-0'>
      {prepareProvider ? (
        <>
          {PROVIDER_CONNECTORS.map((definition) => (
            <ProviderConnector
              key={definition.provider}
              prepare={prepareProvider}
              definition={definition}
              connect={connectProvider}
              onConnected={onProviderConnected}
              onPrepared={onProviderConnected}
            />
          ))}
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
            ? 'Choose a model'
            : (selected?.displayName ?? 'Model unavailable')
        }
        appearance='plain'
        menuSurface='floating'
        menuMinWidth={280}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
      />
    </div>
  );
}
