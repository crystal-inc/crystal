import type { Paint } from '@repo/paint';
import { Select, type SelectOption } from '../inputs/Select';
import type { ColorPickerCapabilities, EditablePaintType } from './types';

interface PaintTypeSelectProps {
  paint: Paint;
  capabilities: ColorPickerCapabilities;
  menuZIndex?: number;
  onChange: (type: EditablePaintType) => void;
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

export function PaintTypeSelect({
  paint,
  capabilities,
  menuZIndex,
  onChange,
}: PaintTypeSelectProps) {
  return (
    <Select
      aria-label='Paint type'
      value={paint.type === 'image' ? 'solid' : paint.type}
      options={capabilities.paintTypes.map(typeToOption)}
      onChange={(value) => onChange(value as EditablePaintType)}
      className='w-full'
      menuZIndex={menuZIndex}
    />
  );
}
