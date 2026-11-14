import { useEffects } from '../hooks/useEffects';
import { Properties } from '../index';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { EFFECT_TYPES, isProgramEffect } from '@repo/paint';
import { EffectRow } from './EffectRow';
import { ProgramEffectRow } from './ProgramEffectRow';
import { EFFECT_PRESENTATION } from '../../values/effect/effectPresentation';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/** The node's effects, added from the section header's "+" menu — the same
 *  menu the Component section grows from. */
export function EffectsInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    effects,
    sourceNode,
    addEffect,
    removeEffect,
    updateEffect,
    changeEffectType,
    opacitySource,
    updateOpacity,
    colorEditBinding,
    programEffectsAt,
    setProgramInput,
  } = useEffects(selection.targets);
  const nodeId = selection.bindingNodeId ?? '';

  return (
    <Properties.Section
      label='Effects'
      showDisclosure={effects.length > 0}
      empty={effects.length === 0}
      action={
        selection.targets.length >= 1 ? (
          <div className='flex items-center gap-1'>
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
                    {EFFECT_PRESENTATION[type].label}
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
        {effects.map((effect, i) =>
          isProgramEffect(effect) ? (
            <ProgramEffectRow
              key={i}
              index={i}
              effect={effect}
              items={programEffectsAt(i)}
              onInputChange={(programId, spec, value) =>
                setProgramInput(i, programId, spec, value)
              }
              onToggleVisible={() =>
                updateEffect(i, { visible: !effect.visible })
              }
              onRemove={() => removeEffect(i)}
            />
          ) : (
            <EffectRow
              key={i}
              nodeId={nodeId}
              sourceNode={sourceNode}
              sceneTarget={selection.targets[0]?.target}
              index={i}
              effect={effect}
              opacitySource={opacitySource(i)}
              colorEditBinding={colorEditBinding(i)}
              onOpacityChange={(source) => updateOpacity(i, source)}
              onUpdate={(patch) => updateEffect(i, patch)}
              onTypeChange={(type) => changeEffectType(i, type)}
              onRemove={() => removeEffect(i)}
            />
          ),
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
