import type { AriaAttributes } from 'react';
import { type TokenValue, hasSource } from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';

interface Props extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  value: TokenValue;
  onChange: (value: TokenValue) => void;
  options: readonly string[];
}

export function SelectValueInput({
  value,
  onChange,
  options,
  ...accessibility
}: Props) {
  const current = hasSource(value) ? value.source : (options[0] ?? '');

  return (
    <Select
      {...accessibility}
      value={current}
      options={options.map((option) => ({ value: option, label: option }))}
      onChange={(source) => onChange({ ...value, source } as TokenValue)}
      className='w-full'
    />
  );
}
