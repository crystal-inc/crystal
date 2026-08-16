import { type TokenValue, hasSource } from '@repo/engine/variables';
import { TokenSelect } from '@/features/editor/ui/values/VariableInput';

interface Props {
  value: TokenValue;
  onChange: (value: TokenValue) => void;
  options: readonly string[];
}

export function SelectValueInput({ value, onChange, options }: Props) {
  const current = hasSource(value) ? value.source : (options[0] ?? '');

  return (
    <TokenSelect
      value={current}
      onChange={(e) => onChange({ ...value, source: e.target.value } as TokenValue)}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </TokenSelect>
  );
}
