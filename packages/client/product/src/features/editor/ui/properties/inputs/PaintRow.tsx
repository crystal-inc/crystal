import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import type { Paint } from '@repo/paint';
import {
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '@repo/ui-kit/color';
import type { BindingTarget } from '@repo/engine/tokens';
import { PropertyInput, ColorInput } from './index';
import { Properties } from '../index';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ColorOpacityRow } from '../../values/color/ColorOpacityRow';
import { FULL_PAINT_PICKER } from '@/features/editor/ui/values/color/EditorColorPickerPopover';

interface PaintRowProps {
  nodeId: string;
  paint: Paint;
  opacity: number;
  visible: boolean;
  paintTarget: BindingTarget;
  opacityTarget: BindingTarget;
  onPaintChange: (paint: Paint, opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
  rowLabel: string;
  kind: 'fill' | 'stroke';
  position: number;
}

export function PaintRow({
  nodeId,
  paint,
  opacity,
  visible,
  paintTarget,
  opacityTarget,
  onPaintChange,
  onOpacityChange,
  onToggleVisibility,
  onRemove,
  rowLabel,
  kind,
  position,
}: PaintRowProps) {
  const displayedOpacity =
    paint.type === 'solid'
      ? effectiveSolidOpacity(paint.color, opacity)
      : opacity;

  function handleOpacityChange(value: number) {
    const nextOpacity = value / 100;
    if (paint.type !== 'solid') {
      onOpacityChange(nextOpacity);
      return;
    }

    const normalized = normalizeSolidOpacity(paint.color, nextOpacity);
    onPaintChange({ ...paint, color: normalized.color }, normalized.opacity);
  }

  // The show/hide + remove are per-fill actions → the gutter, so the input pill
  // holds only the color + opacity and every fill input ends on the same line.
  return (
    <Properties.Field
      gutter={
        <>
          <IconButton
            icon={visible ? Eye : EyeOff}
            variant='compact'
            size={13}
            ariaLabel={`${visible ? 'Hide' : 'Show'} ${kind} ${position}`}
            onClick={onToggleVisibility}
          />
          <IconButton
            icon={Minus}
            variant='compact'
            ariaLabel={`Remove ${kind} ${position}`}
            onClick={onRemove}
          />
        </>
      }
    >
      {/* Two fields side by side — the colour, then its opacity — each its
          own surface, with no rule between them. */}
      <ColorOpacityRow
        color={
          <InputRow className='min-w-0 flex-1 gap-0'>
            <ColorInput
              paint={paint}
              opacity={opacity}
              onPaintChange={onPaintChange}
              nodeId={nodeId}
              target={paintTarget}
              capabilities={FULL_PAINT_PICKER}
              swatchSize={18}
              swatchAppearance='flat'
              ariaLabel={`${rowLabel} color`}
              opacityBinding={{
                target: opacityTarget,
                label: `${rowLabel} opacity`,
                percent: Math.round(displayedOpacity * 100),
              }}
            />
          </InputRow>
        }
        opacity={
          <PropertyInput
            value={Math.round(displayedOpacity * 100)}
            onChange={handleOpacityChange}
            nodeId={nodeId}
            target={opacityTarget}
            ariaLabel={`${rowLabel} opacity`}
            suffix='%'
            min={0}
            max={100}
            // Opacity's Token is bound from the colour picker, beside its
            // opacity slider; this field shows a bound Token's pill but offers no
            // trigger, so it reserves no trigger width — `100%` fits exactly.
            showUnboundTokenPicker={false}
            className='w-[52px] shrink-0 !gap-0.5 !px-2 [&_.min-w-8]:!min-w-0'
          />
        }
      />
    </Properties.Field>
  );
}
