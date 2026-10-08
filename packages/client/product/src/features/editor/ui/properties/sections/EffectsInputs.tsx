import { useState } from 'react';
import { useEffects } from '../hooks/useEffects';
import { Properties } from '../index';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { EFFECT_TYPES } from '@repo/paint';
import { EffectRow, EFFECT_LABELS } from './EffectRow';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { shadowTokenValue } from '@/features/editor/core/values/binding';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';

/** Displays the list of effects applied to a node and provides an add-effect picker. */
export function EffectsInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { effects, addEffect, removeEffect, updateEffect } = useEffects(
    selection.targets,
  );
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
  const [showPicker, setShowPicker] = useState(false);
  const [triggerEl, setTriggerEl] = useState<HTMLDivElement | null>(null);

  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: showPicker,
    onOpenChange: (o) => {
      if (!o) setShowPicker(false);
    },
    anchor: triggerEl,
    placement: 'bottom-end',
    role: 'menu',
  });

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
            <div className='relative' ref={setTriggerEl}>
              <SectionAddButton
                label='Add effect'
                onClick={() => setShowPicker((v) => !v)}
              />
              {showPicker && (
                <FloatingPortal>
                  <div
                    ref={setFloating}
                    {...getFloatingProps()}
                    className='z-50 w-40 max-w-[calc(100vw-1rem)] rounded-md p-1 outline-none'
                    style={{
                      ...floatingStyles,
                      background: 'var(--panel-bg)',
                      border: '0.5px solid var(--panel-border)',
                      boxShadow: 'var(--panel-shadow)',
                    }}
                  >
                    {EFFECT_TYPES.map((type) => (
                      <button
                        key={type}
                        type='button'
                        role='menuitem'
                        onClick={() => {
                          addEffect(type);
                          setShowPicker(false);
                        }}
                        className='flex h-7 w-full cursor-pointer items-center rounded-[5px] px-2 text-left text-label text-foreground-secondary outline-none transition-colors hover:bg-surface-hover hover:text-foreground focus:bg-surface-hover focus:text-foreground'
                      >
                        {EFFECT_LABELS[type]}
                      </button>
                    ))}
                  </div>
                </FloatingPortal>
              )}
            </div>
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
            onRemove={() => removeEffect(i)}
          />
        ))}
      </Properties.Stack>
    </Properties.Section>
  );
}
