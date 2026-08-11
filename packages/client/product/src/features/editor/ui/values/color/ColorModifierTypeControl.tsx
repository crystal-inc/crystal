import type { ColorModifier } from '@repo/engine/variables';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';

const OPTIONS = [
  { value: 'lighten', content: 'Lighten' },
  { value: 'darken', content: 'Darken' },
  { value: 'alpha', content: 'Alpha' },
  { value: 'mix', content: 'Mix' },
] as const;

interface ColorModifierTypeControlProps {
  value: ColorModifier['type'] | null;
  onChange: (type: ColorModifier['type']) => void;
}

export function ColorModifierTypeControl({
  value,
  onChange,
}: ColorModifierTypeControlProps) {
  return (
    <SegmentedControl value={value} options={OPTIONS} onChange={onChange} />
  );
}
