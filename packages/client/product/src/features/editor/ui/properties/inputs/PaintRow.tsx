import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import type { Paint } from '@repo/paint';
import {
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '@repo/ui-kit/color';
import type { BindingTarget } from '@repo/engine/variables';
import { PropertyInput, ColorInput } from './index';
import { Properties } from '../index';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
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
}

export function PaintRow({
  nodeId, paint, opacity, visible,
  paintTarget, opacityTarget,
  onPaintChange, onOpacityChange, onToggleVisibility, onRemove,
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
    onPaintChange(
      { ...paint, color: normalized.color },
      normalized.opacity,
    );
  }

  // The show/hide + remove are per-fill actions → the gutter, so the input pill
  // holds only the color + opacity and every fill input ends on the same line.
  return (
    <Properties.Field
      gutter={
        <>
          <IconButton icon={visible ? Eye : EyeOff} variant="compact" onClick={onToggleVisibility} />
          <IconButton icon={Minus} variant="compact" onClick={onRemove} />
        </>
      }
    >
      <InputRow>
        <ColorInput
          paint={paint}
          opacity={opacity}
          onPaintChange={onPaintChange}
          nodeId={nodeId}
          target={paintTarget}
          capabilities={FULL_PAINT_PICKER}
        />
        <div className="w-px h-4 bg-[var(--panel-separator)]" />
        <PropertyInput
          value={Math.round(displayedOpacity * 100)}
          onChange={handleOpacityChange}
          nodeId={nodeId}
          target={opacityTarget}
          ariaLabel="Opacity"
          suffix="%"
          min={0}
          max={100}
          variant="inline"
          className="!w-[54px] !px-1"
        />
      </InputRow>
    </Properties.Field>
  );
}
