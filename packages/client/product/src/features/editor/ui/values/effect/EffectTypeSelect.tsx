import type { EffectType } from '@repo/paint';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  EFFECT_PRESENTATION,
  EFFECT_TYPE_OPTIONS,
  isEffectType,
} from './effectPresentation';

export function EffectTypeSelect({
  type,
  onChange,
  label = 'Effect type',
}: {
  readonly type: EffectType;
  readonly onChange: (type: EffectType) => void;
  readonly label?: string;
}) {
  const { Icon } = EFFECT_PRESENTATION[type];
  return (
    <Select
      aria-label={label}
      value={type}
      options={EFFECT_TYPE_OPTIONS}
      onChange={(value) => {
        if (isEffectType(value)) onChange(value);
      }}
      leadingIcon={<Icon size={12} aria-hidden='true' />}
      className='min-w-0 flex-1'
      menuMinWidth={160}
    />
  );
}
