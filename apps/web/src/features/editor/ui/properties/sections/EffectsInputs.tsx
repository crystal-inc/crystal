import { useState, useRef } from 'react';
import { Plus } from 'lucide-react';
import { useEffects } from '../hooks/useEffects';
import { Properties } from '../index';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useClickOutside } from '@repo/shared/react';
import type { Effect } from '@repo/paint';
import { EffectRow, EFFECT_LABELS } from './EffectRow';

const EFFECT_TYPES: Effect['type'][] = ['dropShadow', 'innerShadow', 'blur', 'backgroundBlur'];

/** Displays the list of effects applied to a node and provides an add-effect picker. */
export function EffectsInputs({ ids }: { ids: readonly string[] }) {
  const { effects, addEffect, removeEffect, updateEffect } = useEffects(ids);
  const [showPicker, setShowPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  useClickOutside(pickerRef, () => setShowPicker(false), showPicker);
  const nodeId = ids.length === 1 ? ids[0] : '';

  return (
    <Properties.Section
      label="Effects"
      action={
        ids.length === 1 ? (
          <div className="relative" ref={pickerRef}>
            <IconButton icon={Plus} variant="compact" size={10} onClick={() => setShowPicker((v) => !v)} />
            {showPicker && (
              <div
                className="absolute right-0 top-5 z-50 rounded shadow-lg py-1 min-w-[140px]"
                style={{ background: 'var(--panel-bg)', border: '0.5px solid var(--panel-separator)' }}
              >
                {EFFECT_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => { addEffect(type); setShowPicker(false); }}
                    className="w-full text-left px-3 py-1.5 text-[11px] text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                    style={{ background: 'transparent' }}
                  >
                    {EFFECT_LABELS[type]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null
      }
    >
      <div className="flex flex-col gap-2 pt-1.5">
        {effects.map((effect, i) => (
          <EffectRow
            key={effect.referenceId ?? i}
            nodeId={nodeId}
            effect={effect}
            onUpdate={(patch) => updateEffect(i, patch)}
            onRemove={ids.length === 1 ? () => removeEffect(i) : () => {}}
          />
        ))}
        {effects.length === 0 && (
          <div className="flex items-center h-7 text-[11px] text-foreground-muted italic opacity-60">No effects</div>
        )}
      </div>
    </Properties.Section>
  );
}
