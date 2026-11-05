import { Select } from '@repo/ui-kit/inputs/Select';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';

const WEIGHT_OPTIONS = [
  { value: '100', label: 'Thin' },
  { value: '200', label: 'Extra Light' },
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semi Bold' },
  { value: '700', label: 'Bold' },
  { value: '800', label: 'Extra Bold' },
  { value: '900', label: 'Black' },
];
const MIXED = '__mixed__';

/** Font-aware choices shared by text properties and Typography token authoring. */
export function FontWeightSelect({
  value,
  family,
  mixed = false,
  onChange,
  className,
}: {
  readonly value: string;
  readonly family?: string;
  readonly mixed?: boolean;
  readonly onChange: (value: string) => void;
  readonly className?: string;
}) {
  const font = FONT_LIST.find((entry) => entry.family === family);
  const choices = font
    ? WEIGHT_OPTIONS.filter((option) =>
        font.weights.includes(Number(option.value)),
      )
    : WEIGHT_OPTIONS;
  const options = mixed
    ? [{ value: MIXED, label: 'Mixed' }, ...choices]
    : choices.some((option) => option.value === value)
      ? choices
      : [{ value, label: value || '—' }, ...choices];
  return (
    <Select
      aria-label='Font weight'
      className={className}
      value={mixed ? MIXED : value}
      options={options}
      onChange={(next) => {
        if (next !== MIXED) onChange(next);
      }}
    />
  );
}
