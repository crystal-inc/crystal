import type { AgentId, AgentModelSummary } from '@repo/api-contracts';
import { useState, type ReactNode } from 'react';
import { Check, Cloud } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { SelectTrigger } from '@repo/ui-kit/inputs/Select';
import { AGENT_SIGNED_OUT_COPY } from '@/features/ai-agent/domain/aiNotices';
import type {
  ModelPickerView,
  PickerProviderView,
} from '@/features/ai-agent/domain/modelPicker';
import { AppMark } from '@/shared/components/AppMark';
import { AgentMark } from './AgentMark';
import { moveFocusWithArrows, NAV_ITEM_ATTRIBUTE } from './arrowNavigation';
import { PickerWarningDot } from './PickerWarningDot';
import { TerminalFix } from './TerminalFix';

/** The tile that holds the AI Crystal models, after the device providers. */
const CRYSTAL_TILE = 'ai-crystal';
const CRYSTAL_NAME = 'AI Crystal';

type TileId = AgentId | typeof CRYSTAL_TILE;

const NAV_ITEM = { [NAV_ITEM_ATTRIBUTE]: '' };

function RailTile({
  name,
  selected,
  warning,
  onSelect,
  children,
}: Readonly<{
  name: string;
  selected: boolean;
  warning: boolean;
  onSelect(): void;
  children: ReactNode;
}>) {
  return (
    <button
      type='button'
      aria-label={name}
      aria-pressed={selected}
      tabIndex={selected ? 0 : -1}
      {...NAV_ITEM}
      onClick={onSelect}
      className={`relative flex shrink-0 rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--toast-text)]/30 ${
        selected
          ? 'bg-[var(--app-control-hover-bg)] text-[var(--toast-text)]'
          : 'text-[var(--app-label-muted)]'
      }`}
    >
      {children}
      {warning ? (
        <PickerWarningDot
          ring={selected ? '--app-control-hover-bg' : '--toast-bg'}
          className='absolute top-1 right-1'
        />
      ) : null}
    </button>
  );
}

/** A model row: Select's floating-row metrics, a 12 px check slot, the current model checked. */
function ModelRows({
  label,
  models,
  value,
  onSelectModel,
}: Readonly<{
  label: string;
  models: readonly AgentModelSummary[];
  value: string;
  onSelectModel(id: string): void;
}>) {
  const tabStop = models.some((model) => model.id === value)
    ? value
    : models[0]?.id;
  return (
    <div
      role='listbox'
      aria-label={label}
      onKeyDown={moveFocusWithArrows}
      className='flex flex-col'
    >
      {models.map((model) => {
        const current = model.id === value;
        return (
          <button
            key={model.id}
            type='button'
            role='option'
            aria-selected={current}
            tabIndex={model.id === tabStop ? 0 : -1}
            {...NAV_ITEM}
            onClick={() => onSelectModel(model.id)}
            className={`flex min-h-8 w-full items-center gap-1.5 rounded-[6px] py-1.5 pr-2 pl-2.5 text-left text-section-label font-medium outline-none hover:bg-[var(--app-control-hover-bg)] focus-visible:ring-2 focus-visible:ring-[var(--toast-text)]/30 ${
              current ? 'bg-[var(--app-control-hover-bg)]' : ''
            }`}
          >
            <span className='flex w-3 shrink-0 items-center justify-center'>
              {current ? <Check size={12} /> : null}
            </span>
            <span className='min-w-0 flex-1 break-words'>
              {model.displayName}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const noteClassName =
  'py-1 pr-3 pl-2.5 text-caption leading-4 text-[color-mix(in_srgb,var(--toast-text)_60%,transparent)] select-none';

/** The shown provider's pane: its models, or its one way back in, or why it cannot run. */
function ProviderPane({
  provider,
  extraModels,
  localNote,
  value,
  pendingAgentId,
  onSelectModel,
  onReconnect,
}: Readonly<{
  provider: PickerProviderView;
  /** Device models no agent owns, and the note on the local section. */
  extraModels: readonly AgentModelSummary[];
  localNote: string | null;
  value: string;
  pendingAgentId: AgentId | null;
  onSelectModel(id: string): void;
  onReconnect(agentId: AgentId): void;
}>) {
  const { state } = provider;
  const models = [...provider.models, ...extraModels];
  return (
    <>
      {state.kind === 'signed-out' ? (
        <InlineNotice
          severity='warning'
          {...(state.fix.kind === 'reconnect'
            ? {
                action: {
                  label:
                    pendingAgentId === provider.agentId
                      ? 'Reconnecting…'
                      : 'Reconnect',
                  // A running reconnect is not started twice.
                  onClick: () => {
                    if (pendingAgentId !== provider.agentId)
                      onReconnect(provider.agentId);
                  },
                },
              }
            : {})}
        >
          {AGENT_SIGNED_OUT_COPY}
          {state.fix.kind === 'terminal' ? (
            <span className='block text-label leading-4 font-normal text-[var(--foreground-muted)]'>
              <TerminalFix command={state.fix.command} />
            </span>
          ) : null}
        </InlineNotice>
      ) : state.kind === 'unavailable' ? (
        <InlineNotice severity='warning'>{state.message}</InlineNotice>
      ) : provider.note ? (
        <div className={noteClassName}>{provider.note}</div>
      ) : null}
      {localNote ? (
        <InlineNotice severity='warning'>{localNote}</InlineNotice>
      ) : null}
      {state.kind !== 'signed-out' && models.length > 0 ? (
        <ModelRows
          label={`${provider.displayName} models`}
          models={models}
          value={value}
          onSelectModel={onSelectModel}
        />
      ) : null}
    </>
  );
}

function RailCard({
  view,
  value,
  pendingAgentId,
  onSelectModel,
  onReconnect,
}: Readonly<{
  view: ModelPickerView;
  value: string;
  pendingAgentId: AgentId | null;
  onSelectModel(id: string): void;
  onReconnect(agentId: AgentId): void;
}>) {
  const hasCrystal = view.crystalModels.length > 0 || view.crystalNote !== null;
  // The selected AI Crystal model opens its own pane; otherwise the view's initial provider.
  const crystalSelected =
    hasCrystal &&
    (view.crystalNote !== null ||
      view.crystalModels.some((model) => model.id === value));
  const [shown, setShown] = useState<TileId | null>(
    crystalSelected ? CRYSTAL_TILE : view.initialAgentId,
  );
  const provider =
    shown === CRYSTAL_TILE
      ? undefined
      : view.providers.find((candidate) => candidate.agentId === shown);
  const showsCrystal = shown === CRYSTAL_TILE && hasCrystal;
  // Models no agent owns have no tile of their own: they sit in the first provider's pane.
  const first = view.providers[0];
  const owner = provider !== undefined && provider === first;

  return (
    <div className='flex w-[340px] overflow-hidden rounded-[12px] bg-[var(--toast-bg)] text-[var(--toast-text)] shadow-[var(--toast-shadow)]'>
      <div
        role='group'
        aria-label='Providers'
        onKeyDown={moveFocusWithArrows}
        className='flex w-[60px] shrink-0 flex-col items-center gap-1 border-r border-[var(--panel-separator)] px-3 py-1.5'
      >
        {view.providers.map((candidate) => (
          <RailTile
            key={candidate.agentId}
            name={candidate.displayName}
            selected={candidate === provider}
            warning={candidate.state.kind === 'signed-out'}
            onSelect={() => setShown(candidate.agentId)}
          >
            <AgentMark
              agentId={candidate.agentId}
              displayName={candidate.displayName}
              {...(candidate.iconUrl ? { iconUrl: candidate.iconUrl } : {})}
              size='rail'
            />
          </RailTile>
        ))}
        {hasCrystal ? (
          <RailTile
            name={CRYSTAL_NAME}
            selected={showsCrystal}
            warning={false}
            onSelect={() => setShown(CRYSTAL_TILE)}
          >
            <AppMark size='rail'>
              <Cloud aria-hidden='true' size={20} strokeWidth={1.6} />
            </AppMark>
          </RailTile>
        ) : null}
      </div>
      <div className='flex min-w-0 flex-1 flex-col p-1.5'>
        {provider ? (
          <ProviderPane
            provider={provider}
            extraModels={owner ? view.agentlessModels : []}
            localNote={owner ? view.localSection.note : null}
            value={value}
            pendingAgentId={pendingAgentId}
            onSelectModel={onSelectModel}
            onReconnect={onReconnect}
          />
        ) : showsCrystal ? (
          <>
            {view.crystalNote ? (
              <InlineNotice severity='warning'>{view.crystalNote}</InlineNotice>
            ) : null}
            {view.crystalModels.length > 0 ? (
              <ModelRows
                label={`${CRYSTAL_NAME} models`}
                models={view.crystalModels}
                value={value}
                onSelectModel={onSelectModel}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The model picker for more than two device providers: the trigger of the text list, and a
 * two-pane popover, a rail of provider tiles beside the shown provider's pane. A tile changes
 * only the pane; a model closes the popover. What it shows is derived in `modelPickerView`.
 */
export function ProviderRailPicker({
  view,
  value,
  onSelectModel,
  onReconnect,
  onOpen,
  pendingAgentId,
  disabled,
  leadingIcon,
}: Readonly<{
  view: ModelPickerView;
  value: string;
  onSelectModel(modelId: string): void;
  onReconnect(agentId: AgentId): void;
  /** The popover has opened: signed-out agents that sign in in a terminal are checked again. */
  onOpen(): void;
  /** The agent whose reconnect is running. */
  pendingAgentId: AgentId | null;
  disabled: boolean;
  leadingIcon?: ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) onOpen();
  };
  return (
    <>
      <SelectTrigger
        ref={setAnchor}
        aria-label='AI model'
        aria-haspopup='dialog'
        appearance='plain'
        label={view.triggerLabel}
        {...(leadingIcon ? { leadingIcon } : {})}
        chevronSize={10}
        fadeText={false}
        disabled={disabled}
        open={open}
        className='min-w-0 max-w-56 focus-visible:outline-foreground'
        {...(disabled ? {} : { onClick: () => changeOpen(!open) })}
      />
      {open && anchor && !disabled ? (
        <Popover
          aria-label='AI model'
          anchor={anchor}
          placement='bottom-start'
          gap={6}
          surface='bare'
          scroll='none'
          onClose={() => setOpen(false)}
        >
          <RailCard
            view={view}
            value={value}
            pendingAgentId={pendingAgentId}
            onReconnect={onReconnect}
            onSelectModel={(id) => {
              setOpen(false);
              onSelectModel(id);
            }}
          />
        </Popover>
      ) : null}
    </>
  );
}
