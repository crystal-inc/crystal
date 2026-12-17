import { Button } from '@repo/ui-kit/buttons/Button';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { MAX_PROTOTYPE_FLOW_NAME_LENGTH } from '@repo/engine/nodes';
import {
  usePrototypeInteractions,
  useSelectionActions,
  type PrototypeInteractions,
} from '@/features/editor/core/hooks';
import { usePrototypeFocus } from '@/features/editor/core/hooks/usePrototypeFocus';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Properties } from '../index';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PrototypeInteractionRow } from './PrototypeInteractionRow';
import { NO_SCREENS_MESSAGE } from './PrototypePageSection';

/** A click lands on the instance, so a layer inside it never runs an interaction. */
export const INSIDE_INSTANCE_MESSAGE =
  "Layers inside an instance don't run interactions when played. Add one to the instance itself.";

/** A layer that can have interactions but has none yet. */
export const NO_INTERACTIONS_MESSAGE =
  "Drag the handle on the layer's edge onto a screen, or click +.";

export const MULTI_SELECTION_MESSAGE =
  'Interactions are edited one layer at a time.';

/**
 * The Prototype tab for the selection, top to bottom: what the selection is,
 * whether a screen starts a flow, then the layer's interactions. One concrete
 * layer is edited; a multi-selection is offered its first layer. An instance
 * is edited like any layer; a layer inside one is not, because the player
 * never runs it.
 */
export function PrototypeSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const prototype = usePrototypeInteractions(selection);
  if (selection.targets.length !== 1) {
    return <MultiSelectionSection selection={selection} />;
  }
  return (
    <>
      <SelectionContext
        name={selection.targets[0]!.node.name}
        prototype={prototype}
      />
      {prototype.isScreen && prototype.editable && (
        <FlowStartSection prototype={prototype} />
      )}
      <InteractionsSection prototype={prototype} />
    </>
  );
}

/** The layer's name and the screen it sits on. */
function SelectionContext({
  name,
  prototype,
}: {
  name: string;
  prototype: PrototypeInteractions;
}) {
  const where = prototype.isScreen
    ? 'Screen'
    : prototype.ownScreen
      ? `in ${prototype.ownScreen.name}`
      : null;
  return (
    <div className='flex min-w-0 items-baseline gap-2 px-3 pt-2 pb-1'>
      <OverflowFadeText className='min-w-0 text-label font-medium text-foreground'>
        {name}
      </OverflowFadeText>
      {where && (
        <OverflowFadeText className='min-w-0 flex-1 text-label text-foreground-muted'>
          {where}
        </OverflowFadeText>
      )}
    </div>
  );
}

function MultiSelectionSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { setSelection } = useSelectionActions();
  const first = selection.targets[0];
  return (
    <Properties.Section label='Interactions'>
      <Properties.Stack>
        <Properties.EmptyState>{MULTI_SELECTION_MESSAGE}</Properties.EmptyState>
        {first && (
          <Button onClick={() => setSelection([first.target])}>
            Select first layer
          </Button>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/** One row: whether this screen starts a flow, and the flow's name beside it. */
function FlowStartSection({ prototype }: { prototype: PrototypeInteractions }) {
  const { flowStart } = prototype;
  const name = useDraftEditor<string>({
    external: flowStart?.name ?? '',
    onCommit: (next) => {
      const trimmed = next.trim();
      if (trimmed !== '' && trimmed !== flowStart?.name)
        prototype.setFlowStart(trimmed);
    },
  });
  return (
    <Properties.Section label='Flow'>
      <Properties.Field>
        <div className='flex min-w-0 items-center gap-1.5'>
          <Toggle
            aria-label='Start a flow here'
            checked={flowStart !== undefined}
            onChange={(on) =>
              on ? prototype.startFlow() : prototype.setFlowStart(null)
            }
          />
          {flowStart ? (
            <InputRow className='min-w-0 flex-1'>
              <input
                {...name.bindings}
                aria-label='Flow name'
                placeholder='Flow name'
                maxLength={MAX_PROTOTYPE_FLOW_NAME_LENGTH}
                className='min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none'
              />
            </InputRow>
          ) : (
            <span aria-hidden className='text-label text-foreground'>
              Start a flow here
            </span>
          )}
        </div>
      </Properties.Field>
    </Properties.Section>
  );
}

function InteractionsSection({
  prototype,
}: {
  prototype: PrototypeInteractions;
}) {
  // The open row is the view's focused interaction, shared with the canvas:
  // a connection clicked there opens its row here, and the reverse.
  const { focused, focus } = usePrototypeFocus();
  const { nodeId } = prototype;
  const shown = prototype.editable ? prototype.interactions : [];
  const expandedId =
    nodeId !== undefined && focused?.nodeId === nodeId
      ? focused.interactionId
      : null;
  return (
    <Properties.Section
      label='Interactions'
      action={
        prototype.editable ? (
          <SectionAddButton
            label='Add interaction'
            onClick={prototype.add}
            disabled={!prototype.canAdd}
          />
        ) : null
      }
    >
      <Properties.Stack>
        {prototype.failure && (
          <InlineNotice severity='error'>{prototype.failure}</InlineNotice>
        )}
        {prototype.insideInstance && (
          <Properties.EmptyState>
            {INSIDE_INSTANCE_MESSAGE}
          </Properties.EmptyState>
        )}
        {shown.map((interaction) => (
          <PrototypeInteractionRow
            key={interaction.id}
            interaction={interaction}
            screens={prototype.screens}
            fallbackTarget={prototype.defaultTarget}
            expanded={expandedId === interaction.id}
            readOnly={!prototype.editable}
            onToggleExpanded={() =>
              focus(
                expandedId === interaction.id || nodeId === undefined
                  ? null
                  : { nodeId, interactionId: interaction.id },
              )
            }
            onUpdate={(patch) => prototype.update(interaction.id, patch)}
            onUpdateLive={(patch) =>
              prototype.updateLive(interaction.id, patch)
            }
            onRemove={() => prototype.remove(interaction.id)}
          />
        ))}
        {shown.length === 0 && !prototype.insideInstance && (
          <Properties.EmptyState>
            {!prototype.editable
              ? "This layer can't have interactions."
              : prototype.screens.length === 0
                ? NO_SCREENS_MESSAGE
                : NO_INTERACTIONS_MESSAGE}
          </Properties.EmptyState>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
