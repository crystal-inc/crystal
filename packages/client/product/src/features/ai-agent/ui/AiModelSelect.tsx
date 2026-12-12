import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { SelectGroup, SelectNode } from '@repo/ui-kit/inputs/Select';
import { Cloud, Computer } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useModelPicker } from '@/features/ai-agent/core/hooks/useModelPicker';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import type { PickerProviderView } from '@/features/ai-agent/domain/modelPicker';
import {
  localModelsExpected,
  localModelsNote,
} from '@/features/ai-agent/domain/aiNotices';
import { CommandChip } from './CommandChip';
import { PickerWarningDot } from './PickerWarningDot';

const SET_UP = 'action:set-up';
/** The text list keeps today's headings for the two native engines (Claude Code is `Claude`). */
const NATIVE_GROUP_LABELS: Readonly<Partial<Record<string, string>>> = {
  claude: 'Claude',
  codex: 'Codex',
};
const RECONNECT_PREFIX = 'action:reconnect:';

const toOption = (model: AgentModelSummary) => ({
  value: model.id,
  label: model.displayName,
});

/** One provider's group: its models, or its one way back in, or why it cannot run. */
function providerGroup(provider: PickerProviderView): SelectGroup {
  const { state } = provider;
  const label = NATIVE_GROUP_LABELS[provider.agentId] ?? provider.displayName;
  if (state.kind === 'ready')
    return {
      label,
      ...(provider.note ? { note: provider.note } : {}),
      options: provider.models.map(toOption),
    };
  if (state.kind === 'unavailable')
    return {
      label,
      note: state.message,
      options: provider.models.map(toOption),
    };
  return {
    label,
    note: 'You’ve been signed out',
    options:
      state.fix.kind === 'reconnect'
        ? [
            {
              value: `${RECONNECT_PREFIX}${provider.agentId}`,
              label: 'Reconnect',
            },
          ]
        : [
            {
              // The menu is portalled, so the inverted chip mapping goes on the note itself.
              note: (
                <span className='command-chip-on-inverted'>
                  Run <CommandChip command={state.fix.command} /> in your
                  terminal.
                </span>
              ),
              options: [],
            },
          ],
  };
}

/**
 * The model picker (text-list layout). It picks, and offers the one fix of a signed-out
 * provider. What the picker shows is derived in `modelPickerView`.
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
  const picker = useModelPicker({
    models,
    diagnostics,
    allowedModelIds,
    value,
  });
  const { view } = picker;
  const selectable = modelPickerChoices(models, allowedModelIds);
  const crystal = view.crystalModels;
  const inProviderGroup = new Set(
    view.providers.flatMap((provider) => provider.models.map((m) => m.id)),
  );
  // Device models no agent owns (no adapter id) stay in a flat list, as before.
  const unowned = selectable.filter(
    (model) =>
      model.executionLocation === 'device' && !inProviderGroup.has(model.id),
  );
  const localNote =
    view.providers.length === 0 && unowned.length === 0
      ? localModelsNote(models, diagnostics)
      : null;
  const showLocal =
    view.providers.length > 0 || localModelsExpected(models, diagnostics);

  const options: SelectNode[] =
    view.layout === 'set-up'
      ? [{ value: SET_UP, label: 'Set up your agents' }]
      : [
          ...(showLocal
            ? [
                {
                  options: [
                    ...view.providers.map(providerGroup),
                    ...unowned.map(toOption),
                  ],
                  ...(localNote ? { note: localNote } : {}),
                },
              ]
            : []),
          ...(crystal.length
            ? [{ label: 'AI Crystal', options: crystal.map(toOption) }]
            : []),
        ];

  const Icon = view.triggerIcon === 'device' ? Computer : Cloud;
  const icon = (
    <Icon
      {...(view.layout === 'set-up'
        ? {}
        : {
            'aria-label':
              view.triggerIcon === 'device' ? 'On this device' : 'AI Crystal',
          })}
      size={14}
      strokeWidth={1.6}
    />
  );
  return (
    // A flex row, so the trigger is a shrinkable flex item: in a plain block it
    // keeps its content width and overflows its neighbours instead of truncating.
    <div className='flex min-w-0'>
      <Select
        aria-label='AI model'
        value={view.layout === 'set-up' ? '' : value}
        onChange={(next) => {
          if (next === SET_UP) picker.setUp();
          else if (next.startsWith(RECONNECT_PREFIX))
            void picker.reconnect(
              next.slice(
                RECONNECT_PREFIX.length,
              ) as PickerProviderView['agentId'],
            );
          else if (selectable.some((model) => model.id === next))
            onChange(next);
        }}
        onOpenChange={(open) => {
          if (open) picker.onOpen();
        }}
        options={options}
        disabled={disabled}
        placeholder={view.triggerLabel}
        appearance='plain'
        selectionLabel='option'
        leadingIcon={
          view.needsAction ? (
            <span className='relative flex'>
              {icon}
              <PickerWarningDot
                ring='--app-surface-bg'
                className='absolute -top-[3px] -right-[3px]'
              />
            </span>
          ) : (
            icon
          )
        }
        menuSurface='floating'
        menuMinWidth={280}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
      />
    </div>
  );
}
