import { useState } from 'react';
import {
  Eye,
  EyeOff,
  X,
  ChevronDown,
  MoveHorizontal,
  MoveVertical,
  CircleDashed,
  Maximize2,
} from '@repo/ui-kit/icons';
import { BLACK, type Effect } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/variables';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { Properties } from '../index';
import { PropertyInput, ColorInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';

export const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

type EffectField = 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread';

/** Renders a single effect row with expand/collapse, visibility toggle, and type-specific parameter inputs. */
export function EffectRow({
  nodeId,
  index,
  effect,
  onUpdate,
  onRemove,
}: {
  nodeId: string;
  index: number;
  effect: Effect;
  onUpdate: (patch: Partial<Effect>) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isShadow = effect.type === 'dropShadow' || effect.type === 'innerShadow';
  const effectColor = effect.color ?? BLACK;
  const position = index + 1;

  const effectKey = useStableTargetKey(effect.referenceId);
  // This effect's position in `effects[]` — passed to the write-back as
  // `itemIndex` so a commit targets THIS effect even when several effects are
  // still unstamped (see engine `ensureCollectionReferenceId`). Derived here
  // (rather than passed from the parent) via the same graph shadow the `effect`
  // prop comes from, so `indexOf` by reference is reliable; -1 (not found /
  // multi-select) falls back to the engine's first-unstamped strategy.
  const node = useSceneNode(nodeId);
  const itemIndex = node?.components.effects?.effects.indexOf(effect) ?? -1;
  const target = (field: EffectField): BindingTarget =>
    itemIndex >= 0
      ? { kind: 'effect', effectKey, field, itemIndex }
      : { kind: 'effect', effectKey, field };

  return (
    <div role="group" aria-label={`Effect ${position}`}>
      <Properties.Stack gap="1.5">
        <Properties.Field
          gutter={
            <>
              <IconButton icon={effect.visible ? Eye : EyeOff} variant="compact" ariaLabel={`${effect.visible ? 'Hide' : 'Show'} effect ${position}`} onClick={() => onUpdate({ visible: !effect.visible })} />
              <IconButton icon={X} variant="compact" ariaLabel={`Remove effect ${position}`} onClick={onRemove} />
            </>
          }
        >
          <div className="flex items-center gap-1.5">
            <IconButton
              icon={ChevronDown}
              variant="compact"
              size={10}
              ariaLabel={`Effect ${position} details`}
              value={EFFECT_LABELS[effect.type]}
              onClick={() => setExpanded((value) => !value)}
              className={expanded ? '' : '-rotate-90'}
            />
            <span className="flex-1 text-label text-foreground-secondary">
              {EFFECT_LABELS[effect.type]}
            </span>
          </div>
        </Properties.Field>

        {expanded && (
        <div className="flex flex-col gap-1.5 pt-1.5">
          {isShadow && (
            <>
              <Properties.Field>
                <InputRow>
                  <ColorInput
                    paint={{ type: 'solid', color: effectColor }}
                    opacity={1}
                    onPaintChange={(paint) => {
                      if (paint.type === 'solid') onUpdate({ color: paint.color });
                    }}
                    nodeId={nodeId}
                    target={target('color')}
                    ariaLabel={`Effect ${position} color`}
                  />
                </InputRow>
              </Properties.Field>
              <Properties.Field>
                <Properties.Grid>
                  <PropertyInput label={<MoveHorizontal size={11} />} ariaLabel={`Effect ${position} offset x`} value={effect.offset?.x ?? 0} onChange={(v) => onUpdate({ offset: { x: v, y: effect.offset?.y ?? 0 } })} nodeId={nodeId} target={target('offsetX')} />
                  <PropertyInput label={<MoveVertical size={11} />} ariaLabel={`Effect ${position} offset y`} value={effect.offset?.y ?? 0} onChange={(v) => onUpdate({ offset: { x: effect.offset?.x ?? 0, y: v } })} nodeId={nodeId} target={target('offsetY')} />
                  <PropertyInput label={<CircleDashed size={11} />} ariaLabel={`Effect ${position} radius`} value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} nodeId={nodeId} target={target('radius')} />
                  <PropertyInput label={<Maximize2 size={11} />} ariaLabel={`Effect ${position} spread`} value={effect.spread ?? 0} onChange={(v) => onUpdate({ spread: v })} min={0} nodeId={nodeId} target={target('spread')} />
                </Properties.Grid>
              </Properties.Field>
            </>
          )}
          {!isShadow && (
            <Properties.Field>
              <PropertyInput label={<CircleDashed size={11} />} ariaLabel={`Effect ${position} radius`} value={effect.radius} onChange={(v) => onUpdate({ radius: v })} min={0} nodeId={nodeId} target={target('radius')} />
            </Properties.Field>
          )}
        </div>
      )}
      </Properties.Stack>
    </div>
  );
}
