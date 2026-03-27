import { useState } from 'react';
import { Eye, EyeOff, X, ChevronDown } from 'lucide-react';
import { rgbaToHex, BLACK } from '@repo/engine';
import type { Effect } from '@repo/engine/nodes';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';

const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

/** Renders a single effect row with expand/collapse, visibility toggle, and type-specific parameter inputs. */
export function EffectRow({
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
    <Properties.Stack gap="1">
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
        <Properties.Stack gap="1" className="pl-4">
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
              <Properties.Grid>
                <ScrubInput label="X" value={effect.offset?.x ?? 0} onChange={(v) => onUpdate({ offset: { x: v, y: effect.offset?.y ?? 0 } })} />
                <ScrubInput label="Y" value={effect.offset?.y ?? 0} onChange={(v) => onUpdate({ offset: { x: effect.offset?.x ?? 0, y: v } })} />
                <ScrubInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} />
                <ScrubInput label="S" value={effect.spread ?? 0} onChange={(v) => onUpdate({ spread: v })} min={0} />
              </Properties.Grid>
            </>
          )}
          {!isShadow && (
            <ScrubInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} />
          )}
        </Properties.Stack>
      )}
    </Properties.Stack>
  );
}
