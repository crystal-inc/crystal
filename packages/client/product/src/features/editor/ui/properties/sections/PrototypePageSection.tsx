import { useState } from 'react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import {
  SectionAddButton,
  SECTION_HEADER_ACTION_CLASS,
} from '@repo/ui-kit/buttons/SectionAddButton';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import {
  Flag,
  MoreHorizontal,
  PlaySolid,
  Plus,
  Sparks,
} from '@repo/ui-kit/icons';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { MAX_PROTOTYPE_FLOW_NAME_LENGTH } from '@repo/engine/nodes';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import {
  usePrototypeFlows,
  type PrototypeFlowEntry,
  type PrototypeFlows,
} from '@/features/editor/core/hooks/usePrototypeFlows';
import { Properties } from '../index';

/** Shown when the page has no screen for an interaction to lead to. */
export const NO_SCREENS_MESSAGE =
  'Interactions lead to top-level frames. Add a frame (F).';
export const NO_FLOWS_MESSAGE =
  'No flows yet. Connect two screens, or start one with +.';

/**
 * The Prototype tab with nothing selected: the page's flows. A row frames its
 * start screen, ▶ plays it, ⋯ renames it or removes the start. `+` starts a
 * new flow on a screen that starts none, named after the next free `Flow N`.
 * `onConnectWithAi`, when given, offers handing the wiring to the agent.
 */
export function PrototypePageSection({
  onConnectWithAi,
}: {
  onConnectWithAi?: () => void;
}) {
  const flows = usePrototypeFlows();
  return (
    <Properties.Section label='Flows' action={<AddFlowMenu flows={flows} />}>
      <Properties.Stack>
        {flows.failure && (
          <InlineNotice severity='error'>{flows.failure}</InlineNotice>
        )}
        {flows.flows.map((flow) => (
          <FlowRow key={flow.frameId} flow={flow} flows={flows} />
        ))}
        {flows.flows.length === 0 && (
          <Properties.EmptyState>
            {flows.screenCount === 0 ? NO_SCREENS_MESSAGE : NO_FLOWS_MESSAGE}
          </Properties.EmptyState>
        )}
        {onConnectWithAi && flows.screenCount >= 2 && (
          <button
            type='button'
            onClick={onConnectWithAi}
            className='flex h-control w-full items-center gap-1.5 rounded-md px-2 text-left text-label text-foreground-secondary transition-colors hover:text-foreground'
          >
            <Sparks size={14} aria-hidden />
            Connect screens with AI
          </button>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/** `+`: a menu of the screens that start no flow yet. */
function AddFlowMenu({ flows }: { flows: PrototypeFlows }) {
  if (flows.screensWithoutFlow.length === 0) {
    return <SectionAddButton label='Add flow' onClick={() => {}} disabled />;
  }
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Add flow'
        className={SECTION_HEADER_ACTION_CLASS}
      >
        <Plus size={14} />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        {flows.screensWithoutFlow.map((screen) => (
          <ContextMenu.Item
            key={screen.id}
            onSelect={() => flows.start(screen.id)}
          >
            {`Start a flow on ${screen.name}`}
          </ContextMenu.Item>
        ))}
      </ContextMenu.Content>
    </ContextMenu>
  );
}

function FlowRow({
  flow,
  flows,
}: {
  flow: PrototypeFlowEntry;
  flows: PrototypeFlows;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <div role='group' aria-label={flow.name}>
      <Properties.Field>
        <div
          className='flex h-control min-w-0 items-center gap-1 rounded-md pl-2'
          style={{ background: 'var(--panel-input-bg)' }}
        >
          <Flag
            size={12}
            aria-hidden
            className='shrink-0 text-foreground-muted'
          />
          {renaming ? (
            <FlowNameInput
              flow={flow}
              onRename={(name) => flows.rename(flow.frameId, name)}
              onDone={() => setRenaming(false)}
            />
          ) : (
            <button
              type='button'
              aria-label={`Show ${flow.name}`}
              onClick={() => flows.reveal(flow.frameId)}
              className='flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left'
            >
              <OverflowFadeText className='min-w-0 flex-1 text-label text-foreground'>
                {flow.name}
              </OverflowFadeText>
              <OverflowFadeText className='max-w-[45%] min-w-0 text-label text-foreground-muted'>
                {flow.screenName}
              </OverflowFadeText>
            </button>
          )}
          <IconButton
            icon={PlaySolid}
            variant='compact'
            tooltip='Play'
            ariaLabel={`Play ${flow.name}`}
            onClick={() => flows.play(flow.frameId)}
          />
          <ContextMenu>
            <ContextMenu.ButtonTrigger
              label={`${flow.name} options`}
              className={SECTION_HEADER_ACTION_CLASS}
            >
              <MoreHorizontal size={14} />
            </ContextMenu.ButtonTrigger>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={() => setRenaming(true)}>
                Rename
              </ContextMenu.Item>
              <ContextMenu.Item
                onSelect={() => flows.removeStart(flow.frameId)}
              >
                Remove start
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
        </div>
      </Properties.Field>
    </div>
  );
}

function FlowNameInput({
  flow,
  onRename,
  onDone,
}: {
  flow: PrototypeFlowEntry;
  onRename: (name: string) => void;
  onDone: () => void;
}) {
  const name = useDraftEditor<string>({
    external: flow.name,
    onCommit: (next) => {
      const trimmed = next.trim();
      if (trimmed !== '' && trimmed !== flow.name) onRename(trimmed);
      onDone();
    },
    onCancel: onDone,
  });
  return (
    <InputRow className='min-w-0 flex-1'>
      <input
        {...name.bindings}
        // The field exists only for this edit: it takes the keyboard at once.
        autoFocus
        aria-label='Flow name'
        maxLength={MAX_PROTOTYPE_FLOW_NAME_LENGTH}
        className='min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none'
      />
    </InputRow>
  );
}
