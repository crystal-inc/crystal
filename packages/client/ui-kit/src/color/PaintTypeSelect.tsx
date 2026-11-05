import type { GradientPaint, Paint } from '@repo/paint';
import { Select, type SelectOption } from '../inputs/Select';
import type { ColorPickerCapabilities, EditablePaintType } from './types';
import { paintTypeLabel } from './paintTypeLabel';

interface PaintTypeSelectProps {
  paint: GradientPaint;
  capabilities: ColorPickerCapabilities;
  menuZIndex?: number;
  onChange: (type: GradientPaint['type']) => void;
}

function typeToOption(type: EditablePaintType): SelectOption {
  return { value: type, label: paintTypeLabel(type) };
}

function isGradientType(type: Paint['type']): type is GradientPaint['type'] {
  return type !== 'solid' && type !== 'image';
}

export function PaintTypeSelect({
  paint,
  capabilities,
  menuZIndex,
  onChange,
}: PaintTypeSelectProps) {
  return (
    <Select
      aria-label='Gradient type'
      value={paint.type}
      options={capabilities.paintTypes.filter(isGradientType).map(typeToOption)}
      onChange={(value) => onChange(value as GradientPaint['type'])}
      className='w-full'
      menuZIndex={menuZIndex}
    />
  );
}
