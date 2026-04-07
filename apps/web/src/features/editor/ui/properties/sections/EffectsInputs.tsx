import { useState, useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import { useEffects } from '../hooks/useEffects';
import { Properties } from '../index';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { Effect } from '@repo/paint';
import { EffectRow } from './EffectRow';

const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

const EFFECT_TYPES: Effect['type'][] = ['dropShadow', 'innerShadow', 'blur', 'backgroundBlur'];

/** Displays the list of effects applied to a node and provides an add-effect picker. */
export function EffectsInputs({ nodeId }: { nodeId: string }) {
  const { effects, addEffect, removeEffect, updateEffect } = useEffects(nodeId);
  const [showPicker, setShowPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showPicker) return;
    const handler = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowPicker(false);
      }
    };
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [showPicker]);

  return (
    <Properties.Section
      label="Effects"
      action={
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
      }
    >
      <div className="flex flex-col gap-2 pt-1.5">
        {effects.map((effect, i) => (
          <EffectRow
            key={i}
            effect={effect}
            onUpdate={(patch) => updateEffect(i, patch)}
            onRemove={() => removeEffect(i)}
          />
        ))}
        {effects.length === 0 && (
          <span className="text-[11px] text-foreground-muted italic opacity-60">No effects</span>
        )}
      </div>
    </Properties.Section>
  );
}
