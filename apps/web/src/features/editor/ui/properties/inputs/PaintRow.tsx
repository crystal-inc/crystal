import { Eye, EyeOff, Minus } from 'lucide-react';
import type { Paint } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/variables';
import { PropertyInput, ColorInput } from './index';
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
}

export function PaintRow({
  nodeId, paint, opacity, visible,
  paintTarget, opacityTarget,
  onPaintChange, onOpacityChange, onToggleVisibility, onRemove,
  extraPickerTabs,
}: PaintRowProps) {
  return (
    <InputRow className="group">
      <ColorInput
        paint={paint}
        opacity={opacity}
        onPaintChange={onPaintChange}
        nodeId={nodeId}
        target={paintTarget}
        extraPickerTabs={extraPickerTabs}
      />
      <div className="w-px h-4 bg-[var(--panel-separator)]" />
      <PropertyInput
        value={Math.round(opacity * 100)}
        onChange={(v) => onOpacityChange(v / 100)}
        nodeId={nodeId}
        target={opacityTarget}
        label="%"
        min={0}
        max={100}
        variant="inline"
        className="!w-16 !px-1"
      />
      <IconButton
        icon={visible ? Eye : EyeOff}
        variant="compact"
        className="opacity-60 group-hover:opacity-100 transition-opacity"
        onClick={onToggleVisibility}
      />
      <IconButton icon={Minus} variant="compact" onClick={onRemove} />
    </InputRow>
  );
}
