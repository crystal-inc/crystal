import type { GradientPaint, Paint } from '@repo/paint';
import { Select, type SelectOption } from '../inputs/Select';
import type { ColorPickerCapabilities, EditablePaintType } from './types';

interface PaintTypeSelectProps {
  paint: GradientPaint;
  capabilities: ColorPickerCapabilities;
  menuZIndex?: number;
  onChange: (type: GradientPaint['type']) => void;
}

const PAINT_TYPE_LABELS: Record<EditablePaintType, string> = {
  solid: 'Solid',
  'linear-gradient': 'Linear',
  'radial-gradient': 'Radial',
  'angular-gradient': 'Angular',
  'diamond-gradient': 'Diamond',
};

function typeToOption(type: EditablePaintType): SelectOption {
  return { value: type, label: PAINT_TYPE_LABELS[type] };
}

function isGradientType(
  type: Paint['type'],
): type is GradientPaint['type'] {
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
