import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import { Cloud, Computer } from '@repo/ui-kit/icons';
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
}: {
  models: readonly AgentModelSummary[];
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
}) {
  const selectable = modelPickerChoices(
    models.filter(
      (model) =>
        model.availability === 'available' &&
        (allowedModelIds === undefined || allowedModelIds.includes(model.id)),
    ),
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
            options: [
              ...(['claude-code-cli', 'codex-cli'] as const).flatMap(
                (adapterId) => {
                  const engineModels = local.filter(
                    (model) =>
                      model.deviceModel?.adapterId === adapterId ||
                      model.id.startsWith(`device:${adapterId}:`),
                  );
                  if (!engineModels.length) return [];
                  return [
                    {
                      label: adapterId === 'codex-cli' ? 'Codex' : 'Claude',
                      note:
                        adapterId === 'codex-cli'
                          ? 'via your Codex sign-in'
                          : 'via your Claude Code sign-in',
                      options: engineModels.map(toOption),
                    },
                  ];
                },
              ),
              ...local
                .filter(
                  (model) =>
                    !model.deviceModel &&
                    !/^device:(?:claude-code-cli|codex-cli):/.test(model.id),
                )
                .map(toOption),
            ],
            ...(localNote ? { note: localNote } : {}),
          },
        ]
      : []),
    ...(crystal.length
      ? [{ label: 'AI Crystal', options: crystal.map(toOption) }]
      : []),
  ];
  const selected = models.find((model) => model.id === value);
  // Where the chosen model runs is shown as an icon, not as its group's name.
  const LocationIcon =
    selected?.executionLocation === 'device'
      ? Computer
      : selected?.executionLocation === 'crystal'
        ? Cloud
        : null;
  return (
    // A flex row, so the trigger is a shrinkable flex item: in a plain block it
    // keeps its content width and overflows its neighbours instead of truncating.
    <div className='flex min-w-0'>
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
        selectionLabel='option'
        {...(LocationIcon
          ? {
              leadingIcon: (
                <LocationIcon
                  aria-label={
                    selected?.executionLocation === 'device'
                      ? 'On this device'
                      : 'AI Crystal'
                  }
                  size={14}
                  strokeWidth={1.6}
                  className='mr-1'
                />
              ),
            }
          : {})}
        menuSurface='floating'
        menuMinWidth={280}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
      />
    </div>
  );
}
