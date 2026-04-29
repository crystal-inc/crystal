import type { AnyToken } from '@repo/engine/variables';
import { VariableSelect } from './VariableInput';

interface Props {
  value: AnyToken;
  onChange: (value: AnyToken) => void;
  options: readonly string[];
}

export function SelectValueInput({ value, onChange, options }: Props) {
  const current = 'source' in value ? value.source : (options[0] ?? '');

  return (
    <VariableSelect
      value={current}
      onChange={(e) => onChange({ ...value, source: e.target.value } as AnyToken)}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </VariableSelect>
  );
}
