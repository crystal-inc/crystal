import { useState } from 'react';
import { Eye, EyeOff, Minus, SlidersHorizontal } from '@repo/ui-kit/icons';
import { BLACK, EFFECT_TYPES, type Effect } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/tokens';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import { Properties } from '../index';
import { PropertyInput, ColorInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { cn } from '@repo/ui-kit/utils/cn';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';

export const EFFECT_LABELS: Record<Effect['type'], string> = {
  dropShadow: 'Drop Shadow',
  innerShadow: 'Inner Shadow',
  blur: 'Blur',
  backgroundBlur: 'Background Blur',
};

const EFFECT_TYPE_OPTIONS = EFFECT_TYPES.map((type) => ({
  value: type,
  label: EFFECT_LABELS[type],
}));

type EffectField = 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread';

/**
 * One effect, laid out like a Fill or Stroke row: its settings toggle and its
 * kind in one line, show / remove in the gutter, and — once opened — the
 * parameters underneath, each named.
 */
export function EffectRow({
  nodeId,
  index,
  effect,
  onUpdate,
  onTypeChange,
  onRemove,
}: {
  nodeId: string;
  index: number;
  effect: Effect;
  onUpdate: (patch: Partial<Effect>) => void;
  onTypeChange: (type: Effect['type']) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isShadow =
    effect.type === 'dropShadow' || effect.type === 'innerShadow';
  const effectColor = effect.color ?? BLACK;
  const position = index + 1;

  const effectKey = useStableTargetKey(effect.referenceId);
  const target = (field: EffectField): BindingTarget => ({
    kind: 'effect',
    effectKey,
    field,
    itemIndex: index,
  });

  const radiusInput = (
    <PropertyInput
      label='Blur'
      ariaLabel={`Effect ${position} radius`}
      value={effect.radius}
      onChange={(v) => onUpdate({ radius: v })}
      min={0}
      nodeId={nodeId}
      target={target('radius')}
    />
  );

  return (
    <div role='group' aria-label={`Effect ${position}`}>
      <Properties.Stack gap='1.5'>
        <Properties.Field
          gutter={
            <>
              <IconButton
                icon={effect.visible ? Eye : EyeOff}
                variant='compact'
                ariaLabel={`${effect.visible ? 'Hide' : 'Show'} effect ${position}`}
                onClick={() => onUpdate({ visible: !effect.visible })}
              />
              <IconButton
                icon={Minus}
                variant='compact'
                ariaLabel={`Remove effect ${position}`}
                onClick={onRemove}
              />
            </>
          }
        >
          <div className='flex min-w-0 items-center gap-1.5'>
            <button
              type='button'
              aria-label={`Effect ${position} details`}
              aria-pressed={expanded}
              title='Effect settings'
              value={EFFECT_LABELS[effect.type]}
              onClick={() => setExpanded((value) => !value)}
              className={cn(
                'flex size-control shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:text-foreground',
                expanded && PANEL_TOGGLE_ACTIVE_CLASS,
              )}
              style={
                expanded ? undefined : { background: 'var(--panel-input-bg)' }
              }
            >
              <SlidersHorizontal size={14} />
            </button>
            <Select
              aria-label={`Effect ${position} type`}
              value={effect.type}
              onChange={(v) => onTypeChange(v as Effect['type'])}
              options={EFFECT_TYPE_OPTIONS}
              className='min-w-0 flex-1'
            />
          </div>
        </Properties.Field>

        {expanded &&
          (isShadow ? (
            <>
              <Properties.Field>
                <InputRow>
                  <ColorInput
                    paint={{ type: 'solid', color: effectColor }}
                    opacity={1}
                    onPaintChange={(paint) => {
                      if (paint.type === 'solid')
                        onUpdate({ color: paint.color });
                    }}
                    nodeId={nodeId}
                    target={target('color')}
                    ariaLabel={`Effect ${position} color`}
                  />
                </InputRow>
              </Properties.Field>
              <Properties.Field>
                <Properties.Grid className='gap-1.5'>
                  <PropertyInput
                    label='X'
                    ariaLabel={`Effect ${position} offset x`}
                    value={effect.offset?.x ?? 0}
                    onChange={(v) =>
                      onUpdate({ offset: { x: v, y: effect.offset?.y ?? 0 } })
                    }
                    nodeId={nodeId}
                    target={target('offsetX')}
                  />
                  <PropertyInput
                    label='Y'
                    ariaLabel={`Effect ${position} offset y`}
                    value={effect.offset?.y ?? 0}
                    onChange={(v) =>
                      onUpdate({ offset: { x: effect.offset?.x ?? 0, y: v } })
                    }
                    nodeId={nodeId}
                    target={target('offsetY')}
                  />
                  {radiusInput}
                  <PropertyInput
                    label='Spread'
                    ariaLabel={`Effect ${position} spread`}
                    value={effect.spread ?? 0}
                    onChange={(v) => onUpdate({ spread: v })}
                    min={0}
                    nodeId={nodeId}
                    target={target('spread')}
                  />
                </Properties.Grid>
              </Properties.Field>
            </>
          ) : (
            <Properties.Field>{radiusInput}</Properties.Field>
          ))}
      </Properties.Stack>
    </div>
  );
}
