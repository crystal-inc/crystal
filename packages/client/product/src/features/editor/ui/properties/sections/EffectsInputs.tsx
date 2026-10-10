import { useEffects } from '../hooks/useEffects';
import { Properties } from '../index';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { EFFECT_TYPES } from '@repo/paint';
import { EffectRow, EFFECT_LABELS } from './EffectRow';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { shadowTokenValue } from '@/features/editor/core/values/binding';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';

/** The node's effects, added from the section header's "+" menu — the same
 *  menu the Component section grows from. */
export function EffectsInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { effects, addEffect, removeEffect, updateEffect, changeEffectType } =
    useEffects(selection.targets);
  // Spec §5.3 / deviation 2: a Shadow Token is the node's whole shadow list, so
  // it binds on the section header rather than on one row.
  const shadowStyle = useCompositeTokenBinding({
    nodeId: selection.bindingNodeId,
    property: 'effect.boxShadow',
    currentValue: shadowTokenValue(effects),
  });
  const hasShadow = effects.some(
    (effect) => effect.type === 'dropShadow' || effect.type === 'innerShadow',
  );
  const nodeId = selection.bindingNodeId ?? '';

  return (
    <Properties.Section
      label='Effects'
      showDisclosure={effects.length > 0}
      empty={effects.length === 0}
      action={
        selection.targets.length >= 1 ? (
          <div className='flex items-center gap-1'>
            {hasShadow && selection.bindingNodeId ? (
              <CompositeTokenSlot binding={shadowStyle} name='Shadow style' />
            ) : null}
            <ContextMenu>
              <ContextMenu.ButtonTrigger
                label='Add effect'
                className={SECTION_HEADER_ACTION_CLASS}
              >
                <Plus size={14} />
              </ContextMenu.ButtonTrigger>
              <ContextMenu.Content>
                {EFFECT_TYPES.map((type) => (
                  <ContextMenu.Item key={type} onSelect={() => addEffect(type)}>
                    {EFFECT_LABELS[type]}
                  </ContextMenu.Item>
                ))}
              </ContextMenu.Content>
            </ContextMenu>
          </div>
        ) : null
      }
    >
      <Properties.Stack>
        {/* Index key (deliberately NOT `referenceId ?? i`) — the same reasoning
            FillInputs and StrokeInputs already record: an effect gains its
            `referenceId` mid-session, the first time a Token is bound to any of
            its fields, so a referenceId-derived key FLIPS exactly then →
            remount → the row's `expanded` state resets → the parameters
            collapse, taking the binding readouts of the very Token that was
            just applied with them. `referenceId` is owned by the binding
            subsystem (not stable, not present at creation), so it can't be the
            key. Trade-off: a middle removal briefly bleeds transient row-local
            UI state onto the shifted item, never data. */}
        {effects.map((effect, i) => (
          <EffectRow
            key={i}
            nodeId={nodeId}
            index={i}
            effect={effect}
            onUpdate={(patch) => updateEffect(i, patch)}
            onTypeChange={(type) => changeEffectType(i, type)}
            onRemove={() => removeEffect(i)}
          />
        ))}
      </Properties.Stack>
    </Properties.Section>
  );
}
