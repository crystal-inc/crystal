import type { AriaAttributes } from 'react';
import { type TokenValue, hasSource } from '@repo/engine/tokens';
import { TokenSelect } from '@/features/editor/ui/values/TokenInput';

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
    <TokenSelect
      {...accessibility}
      value={current}
      onChange={(e) =>
        onChange({ ...value, source: e.target.value } as TokenValue)
      }
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
    </TokenSelect>
  );
}
