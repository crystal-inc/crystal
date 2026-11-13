import { Tooltip } from '@repo/ui-kit/overlays';
import { useState } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PaintEditBinding } from '../inputs/PaintEditBinding';
import { Eye, EyeOff, Minus, SlidersHorizontal } from '@repo/ui-kit/icons';
import { BLACK, type BuiltinEffect, type EffectType } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/tokens';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ShadowColorOpacityInput } from '../../values/color/ShadowColorOpacityInput';
import { EffectTypeSelect } from '../../values/effect/EffectTypeSelect';
import {
  EffectFields,
  type EffectFieldKey,
} from '../../values/effect/EffectFields';
import { EFFECT_PRESENTATION } from '../../values/effect/effectPresentation';
import { CompositeTokenSlot } from '../../values/binding/CompositeTokenSlot';
import { useCompositeTokenBinding } from '../../values/binding/useCompositeTokenBinding';
import { effectTokenValue } from '@/features/editor/core/values/binding/tokenValueFromProperty';
import { cn } from '@repo/ui-kit/utils/cn';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';

/**
 * One effect, laid out like a Fill or Stroke row: its settings toggle and its
 * kind in one line, show / remove in the gutter, and — once opened — the
 * parameters underneath, each named.
 */
export function EffectRow({
  nodeId,
  sourceNode,
  sceneTarget,
  index,
  effect,
  onUpdate,
  opacitySource,
  colorEditBinding,
  onOpacityChange,
  onTypeChange,
  onRemove,
}: {
  nodeId: string;
  sourceNode?: BaseNode;
  sceneTarget?: SceneTarget;
  index: number;
  effect: BuiltinEffect;
  onUpdate: (patch: Partial<BuiltinEffect>) => void;
  opacitySource?: string;
  colorEditBinding: PaintEditBinding;
  onOpacityChange: (source: string | undefined) => void;
  onTypeChange: (type: EffectType) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const effectColor = effect.color ?? BLACK;
  const position = index + 1;

  const effectKey = useStableTargetKey(effect.referenceId);
  const effectStyle = useCompositeTokenBinding({
    nodeId: nodeId || undefined,
    property: 'effect.all',
    effectKey,
    itemIndex: index,
    currentValue: effectTokenValue(effect),
    sourceNode,
  });
  const target = (field: EffectFieldKey): BindingTarget => ({
    kind: 'effect',
    effectKey,
    field,
    itemIndex: index,
  });

  const radiusInput = (
    <PropertyInput
      label='Blur'
      ariaLabel={`Effect ${position} radius`}
      labelTooltip='Blur radius'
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
              {nodeId && (
                <CompositeTokenSlot
                  binding={effectStyle}
                  name={`Effect ${position}`}
                />
              )}
              <IconButton
                icon={effect.visible ? Eye : EyeOff}
                variant='compact'
                tooltip={effect.visible ? 'Hide effect' : 'Show effect'}
                ariaLabel={`${effect.visible ? 'Hide' : 'Show'} effect ${position}`}
                onClick={() => onUpdate({ visible: !effect.visible })}
              />
              <IconButton
                icon={Minus}
                variant='compact'
                tooltip='Remove effect'
                ariaLabel={`Remove effect ${position}`}
                onClick={onRemove}
              />
            </>
          }
        >
          <div className='flex min-w-0 items-center gap-1.5'>
            <Tooltip label='Effect settings' size='compact'>
              <button
                type='button'
                aria-label={`Effect ${position} details`}
                aria-pressed={expanded}
                value={EFFECT_PRESENTATION[effect.type].label}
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
            </Tooltip>
            <EffectTypeSelect
              label={`Effect ${position} type`}
              type={effect.type}
              onChange={onTypeChange}
            />
          </div>
        </Properties.Field>

        {expanded && (
          <EffectFields
            type={effect.type}
            renderField={(field) => {
              if (field === 'color')
                return (
                  <ShadowColorOpacityInput
                    sceneTarget={sceneTarget}
                    nodeId={nodeId}
                    target={target('color')}
                    color={effectColor}
                    opacitySource={opacitySource}
                    editBinding={colorEditBinding}
                    onOpacityChange={onOpacityChange}
                    label={`Effect ${position}`}
                    onColorChange={(color) => onUpdate({ color })}
                  />
                );
              if (field === 'radius') return radiusInput;
              if (field === 'spread')
                return (
                  <PropertyInput
                    label='Spread'
                    ariaLabel={`Effect ${position} spread`}
                    labelTooltip='Spread'
                    value={effect.spread ?? 0}
                    min={0}
                    onChange={(value) => onUpdate({ spread: value })}
                    nodeId={nodeId}
                    target={target('spread')}
                  />
                );
              const axis = field === 'offsetX' ? 'x' : 'y';
              return (
                <PropertyInput
                  label={axis.toUpperCase()}
                  ariaLabel={`Effect ${position} offset ${axis}`}
                  labelTooltip={`${axis.toUpperCase()} offset`}
                  value={effect.offset?.[axis] ?? 0}
                  onChange={(value) =>
                    onUpdate({
                      offset: {
                        x: effect.offset?.x ?? 0,
                        y: effect.offset?.y ?? 0,
                        [axis]: value,
                      },
                    })
                  }
                  nodeId={nodeId}
                  target={target(field)}
                />
              );
            }}
          />
        )}
      </Properties.Stack>
    </div>
  );
}
