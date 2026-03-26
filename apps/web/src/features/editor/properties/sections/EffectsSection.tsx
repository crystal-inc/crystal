import { useState, useEffect, useRef } from 'react';
import { Eye, EyeOff, Plus, X, ChevronDown } from 'lucide-react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { Effect } from '@repo/engine/nodes';
import type { RGBA } from '@repo/engine';
import { rgbaToHex } from '@repo/engine';
import type { SectionProps } from './NodeProperties';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { ColorSwatch } from '../color/ColorSwatch';
import { ColorPickerPopover } from '../color/ColorPickerPopover';

const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };

const DEFAULT_EFFECTS: Record<Effect['type'], Effect> = {
  dropShadow: { type: 'dropShadow', visible: true, color: BLACK, offset: { x: 0, y: 4 }, radius: 4, spread: 0 },
  innerShadow: { type: 'innerShadow', visible: true, color: BLACK, offset: { x: 0, y: 2 }, radius: 4, spread: 0 },
  blur: { type: 'blur', visible: true, radius: 4 },
  backgroundBlur: { type: 'backgroundBlur', visible: true, radius: 10 },
};

function EffectRow({
  effect,
  onUpdate,
  onRemove,
}: {
  effect: Effect;
  onUpdate: (patch: Partial<Effect>) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [colorPickerRect, setColorPickerRect] = useState<DOMRect | null>(null);
  const isShadow = effect.type === 'dropShadow' || effect.type === 'innerShadow';
  const effectColor = effect.color ?? BLACK;

  return (
    <PropertyStack gap="1">
      <div className="flex items-center gap-1.5">
        <IconButton
          icon={ChevronDown}
          variant="compact"
          size={10}
          onClick={() => setExpanded((v) => !v)}
          className={expanded ? '' : '-rotate-90'}
        />
        <span className="flex-1 text-[11px] text-foreground-secondary">
          {EFFECT_LABELS[effect.type]}
        </span>
        <IconButton icon={effect.visible ? Eye : EyeOff} variant="compact" onClick={() => onUpdate({ visible: !effect.visible })} />
        <IconButton icon={X} variant="compact" onClick={onRemove} />
      </div>

      {expanded && (
        <PropertyStack gap="1" className="pl-4">
          {isShadow && (
            <>
              <div className="flex items-center gap-1.5">
                <ColorSwatch
                  paint={{ type: 'solid', color: effectColor }}
                  size={20}
                  onClick={(e) => setColorPickerRect((e.currentTarget as HTMLElement).getBoundingClientRect())}
                />
                {colorPickerRect && (
                  <ColorPickerPopover
                    paint={{ type: 'solid', color: effectColor }}
                    opacity={1}
                    onChange={(paint) => {
                      if (paint.type === 'solid') onUpdate({ color: paint.color });
                    }}
                    onClose={() => setColorPickerRect(null)}
                    anchorRect={colorPickerRect}
                    solidOnly
                  />
                )}
                <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                  {rgbaToHex(effectColor)}
                </span>
              </div>
              <PropertyGrid>
                <ScrubInput label="X" value={effect.offset?.x ?? 0} onChange={(v) => onUpdate({ offset: { x: v, y: effect.offset?.y ?? 0 } })} />
                <ScrubInput label="Y" value={effect.offset?.y ?? 0} onChange={(v) => onUpdate({ offset: { x: effect.offset?.x ?? 0, y: v } })} />
                <ScrubInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} />
                <ScrubInput label="S" value={effect.spread ?? 0} onChange={(v) => onUpdate({ spread: v })} min={0} />
              </PropertyGrid>
            </>
          )}
          {!isShadow && (
            <ScrubInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} />
          )}
        </PropertyStack>
      )}
    </PropertyStack>
  );
}

export default function EffectsSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const [showPicker, setShowPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const effectsComponent = useSceneStore((s) => s.getNode(nodeId)?.components.effects);
  const effects = effectsComponent?.effects ?? [];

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

  function update(index: number, patch: Partial<Effect>) {
    const next = effects.map((e, i) => (i === index ? { ...e, ...patch } as Effect : e));
    updateComponent(nodeId, 'effects', { effects: next });
  }

  function addEffect(type: Effect['type']) {
    updateComponent(nodeId, 'effects', { effects: [...effects, { ...DEFAULT_EFFECTS[type] }] });
    setShowPicker(false);
  }

  function removeEffect(index: number) {
    updateComponent(nodeId, 'effects', { effects: effects.filter((_, i) => i !== index) });
  }

  return (
    <Section
      label="Effects"
      action={
        <div className="relative" ref={pickerRef}>
          <IconButton icon={Plus} variant="compact" size={10} onClick={() => setShowPicker((v) => !v)} />
          {showPicker && (
            <div
              className="absolute right-0 top-5 z-50 rounded shadow-lg py-1 min-w-[140px]"
              style={{ background: 'var(--panel-bg)', border: '0.5px solid var(--panel-separator)' }}
            >
              {(Object.keys(DEFAULT_EFFECTS) as Effect['type'][]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => addEffect(type)}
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
            onUpdate={(patch) => update(i, patch)}
            onRemove={() => removeEffect(i)}
          />
        ))}
        {effects.length === 0 && (
          <span className="text-[10px] text-foreground-muted">No effects</span>
        )}
      </div>
    </Section>
  );
}
