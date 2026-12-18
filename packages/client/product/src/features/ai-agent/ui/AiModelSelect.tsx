import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { SelectGroup, SelectNode } from '@repo/ui-kit/inputs/Select';
import { useRef } from 'react';
import { Cloud, Computer } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useModelPicker } from '@/features/ai-agent/core/hooks/useModelPicker';
import type { PickerProviderView } from '@/features/ai-agent/domain/modelPicker';
import {
  AGENT_SIGNED_OUT_COPY,
  type AgentModelCatalogStatus,
} from '@/features/ai-agent/domain/aiNotices';
import { AgentMark } from './AgentMark';
import { PickerWarningDot } from './PickerWarningDot';
import { ProviderRailPicker } from './ProviderRailPicker';
import { TerminalFix } from './TerminalFix';

const ACTION_PREFIX = 'action:';
const SET_UP = `${ACTION_PREFIX}set-up`;
const RECONNECT_PREFIX = `${ACTION_PREFIX}reconnect:`;

const toOption = (model: AgentModelSummary) => ({
  value: model.id,
  label: model.displayName,
});

/** One provider's group: its models, or its one way back in, or why it cannot run. */
function providerGroup(
  provider: PickerProviderView,
  reconnecting: boolean,
): SelectGroup {
  const { state } = provider;
  const label = provider.heading;
  if (state.kind === 'ready')
    return {
      label,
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
    note: AGENT_SIGNED_OUT_COPY,
    options:
      state.fix.kind === 'reconnect'
        ? [
            {
              value: `${RECONNECT_PREFIX}${provider.agentId}`,
              // A running reconnect is shown as such and not started again.
              label: reconnecting ? 'Reconnecting…' : 'Reconnect',
            },
          ]
        : [
            {
              // The menu is portalled, so the inverted chip mapping goes on the note itself.
              note: (
                <span className='command-chip-on-inverted'>
                  <TerminalFix command={state.fix.command} />
                </span>
              ),
              options: [],
            },
          ],
  };
}

/**
 * The model picker: the text list, or the provider rail for more than two device providers. It
 * picks, and offers the one fix of a signed-out provider. What it shows is derived in
 * `modelPickerView`.
 */
export function AiModelSelect({
  models,
  value,
  onChange,
  status,
  disabled = false,
  diagnostics,
  allowedModelIds,
}: {
  models: readonly AgentModelSummary[];
  value: string;
  onChange(value: string): void;
  /** The models' load state: the picker is inert while they load and offers no set-up before. */
  status: AgentModelCatalogStatus;
  disabled?: boolean;
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
}) {
  const picker = useModelPicker({
    models,
    diagnostics,
    allowedModelIds,
    value,
    status,
  });
  const { view } = picker;
  // A closed menu still selects on type, as a native <select> does; an action only runs from
  // the open menu, so a stray key press never starts a sign-in. `Select` reports a pick before
  // it closes.
  const menuOpen = useRef(false);

  const options: SelectNode[] =
    view.layout === 'set-up'
      ? [{ value: SET_UP, label: 'Set up your agents' }]
      : [
          ...(view.localSection.visible
            ? [
                {
                  options: [
                    ...view.providers.map((provider) =>
                      providerGroup(
                        provider,
                        picker.pendingAgentId === provider.agentId,
                      ),
                    ),
                    ...view.agentlessModels.map(toOption),
                  ],
                  ...(view.localSection.note
                    ? { note: view.localSection.note }
                    : {}),
                },
              ]
            : []),
          ...(view.crystalModels.length || view.crystalNote
            ? [
                {
                  label: 'AI Crystal',
                  ...(view.crystalNote ? { note: view.crystalNote } : {}),
                  options: view.crystalModels.map(toOption),
                },
              ]
            : []),
        ];

  const { triggerIcon } = view;
  const monitor = <Computer aria-hidden='true' size={14} strokeWidth={1.6} />;
  const iconLabel =
    triggerIcon === 'crystal'
      ? 'AI Crystal'
      : triggerIcon === 'device'
        ? 'On this device'
        : triggerIcon?.displayName;
  const leadingIcon = (
    <span
      role={iconLabel ? 'img' : undefined}
      aria-label={iconLabel}
      className='relative mr-1 flex size-3.5 [&>span:first-child]:size-full'
    >
      {triggerIcon === 'crystal' ? (
        <Cloud aria-hidden='true' size={14} strokeWidth={1.6} />
      ) : !triggerIcon || triggerIcon === 'device' ? (
        monitor
      ) : (
        <AgentMark
          agentId={triggerIcon.agentId}
          displayName={triggerIcon.displayName}
          {...(triggerIcon.iconUrl ? { iconUrl: triggerIcon.iconUrl } : {})}
          fallback={monitor}
        />
      )}
      {view.needsAction ? (
        <PickerWarningDot
          ring='--app-surface-bg'
          className='absolute -top-[3px] -right-[3px]'
        />
      ) : null}
    </span>
  );
  const reconnecting = (next: string) =>
    view.providers.find(
      (provider) => next === `${RECONNECT_PREFIX}${provider.agentId}`,
    );
  if (view.layout === 'rail')
    return (
      <div className='flex min-w-0'>
        <ProviderRailPicker
          view={view}
          value={value}
          // Reconnect only exists in the open popover, so a stray key press never starts a sign-in.
          onSelectModel={(next) => {
            if (view.selectableModelIds.has(next)) onChange(next);
          }}
          onReconnect={picker.reconnect}
          onOpen={picker.onOpen}
          pendingAgentId={picker.pendingAgentId}
          disabled={disabled || view.inert}
          leadingIcon={leadingIcon}
        />
      </div>
    );
  return (
    // A flex row, so the trigger is a shrinkable flex item: in a plain block it
    // keeps its content width and overflows its neighbours instead of truncating.
    <div className='flex min-w-0'>
      <Select
        aria-label='AI model'
        value={view.layout === 'set-up' ? '' : value}
        onChange={(next) => {
          if (next.startsWith(ACTION_PREFIX) && !menuOpen.current) return;
          const provider = reconnecting(next);
          if (next === SET_UP) picker.setUp();
          else if (provider) {
            if (picker.pendingAgentId !== provider.agentId)
              void picker.reconnect(provider.agentId);
          } else if (view.selectableModelIds.has(next)) onChange(next);
        }}
        onOpenChange={(open) => {
          menuOpen.current = open;
          if (open) picker.onOpen();
        }}
        options={options}
        disabled={disabled || view.inert}
        placeholder={view.triggerLabel}
        appearance='plain'
        selectionLabel='option'
        leadingIcon={leadingIcon}
        menuSurface='floating'
        menuMinWidth={280}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
      />
    </div>
  );
}
