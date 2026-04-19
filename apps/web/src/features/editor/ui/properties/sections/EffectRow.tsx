import { useState } from 'react';
import { Eye, EyeOff, X, ChevronDown } from 'lucide-react';
import { BLACK, type Effect } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import type { BindingTarget } from '@repo/engine/variables';
import { Properties } from '../index';
import { PropertyInput, ColorInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';

export const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

function effectTarget(
  effect: { referenceId?: string },
  field: 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread',
): BindingTarget {
  return { kind: 'effect', effectKey: effect.referenceId ?? generateId(), field };
}

/** Renders a single effect row with expand/collapse, visibility toggle, and type-specific parameter inputs. */
export function EffectRow({
  nodeId,
  effect,
  onUpdate,
  onRemove,
}: {
  nodeId: string;
  effect: Effect;
  onUpdate: (patch: Partial<Effect>) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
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
                <ColorInput
                  paint={{ type: 'solid', color: effectColor }}
                  opacity={1}
                  onPaintChange={(paint) => {
                    if (paint.type === 'solid') onUpdate({ color: paint.color });
                  }}
                  nodeId={nodeId}
                  target={effectTarget(effect, 'color')}
                />
              </div>
              <Properties.Grid>
                <PropertyInput label="X" value={effect.offset?.x ?? 0} onChange={(v) => onUpdate({ offset: { x: v, y: effect.offset?.y ?? 0 } })} nodeId={nodeId} target={effectTarget(effect, 'offsetX')} />
                <PropertyInput label="Y" value={effect.offset?.y ?? 0} onChange={(v) => onUpdate({ offset: { x: effect.offset?.x ?? 0, y: v } })} nodeId={nodeId} target={effectTarget(effect, 'offsetY')} />
                <PropertyInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} nodeId={nodeId} target={effectTarget(effect, 'radius')} />
                <PropertyInput label="S" value={effect.spread ?? 0} onChange={(v) => onUpdate({ spread: v })} min={0} nodeId={nodeId} target={effectTarget(effect, 'spread')} />
              </Properties.Grid>
            </>
          )}
          {!isShadow && (
            <PropertyInput label="B" value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} nodeId={nodeId} target={effectTarget(effect, 'radius')} />
          )}
        </Properties.Stack>
      )}
    </Properties.Stack>
  );
}
