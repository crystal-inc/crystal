import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import type { Paint } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/variables';
import { PropertyInput, ColorInput } from './index';
import { Properties } from '../index';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import type { ReactNode } from 'react';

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
  extraPickerTabs?: ReactNode;
  rowLabel: string;
  kind: 'fill' | 'stroke';
  position: number;
}

export function PaintRow({
  nodeId, paint, opacity, visible,
  paintTarget, opacityTarget,
  onPaintChange, onOpacityChange, onToggleVisibility, onRemove,
  extraPickerTabs, rowLabel, kind, position,
}: PaintRowProps) {
  // The show/hide + remove are per-fill actions → the gutter, so the input pill
  // holds only the color + opacity and every fill input ends on the same line.
  return (
    <Properties.Field
      gutter={
        <>
          <IconButton icon={visible ? Eye : EyeOff} variant="compact" ariaLabel={`${visible ? 'Hide' : 'Show'} ${kind} ${position}`} onClick={onToggleVisibility} />
          <IconButton icon={Minus} variant="compact" ariaLabel={`Remove ${kind} ${position}`} onClick={onRemove} />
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
          extraPickerTabs={extraPickerTabs}
          ariaLabel={`${rowLabel} color`}
        />
        <div className="w-px h-4 bg-[var(--panel-separator)]" />
        <PropertyInput
          value={Math.round(opacity * 100)}
          onChange={(v) => onOpacityChange(v / 100)}
          nodeId={nodeId}
          target={opacityTarget}
          ariaLabel={`${rowLabel} opacity`}
          suffix="%"
          min={0}
          max={100}
          variant="inline"
          className="!w-[70px] !px-1"
        />
      </InputRow>
    </Properties.Field>
  );
}
