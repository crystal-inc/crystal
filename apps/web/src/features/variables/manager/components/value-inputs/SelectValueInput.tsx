import type { AnyVariableValue } from '@repo/engine/variables';
import { VariableSelect } from './VariableInput';

interface Props {
  value: AnyVariableValue;
  onChange: (value: AnyVariableValue) => void;
  options: readonly string[];
}

export function SelectValueInput({ value, onChange, options }: Props) {
  const current = 'source' in value ? value.source : (options[0] ?? '');

  return (
    <VariableSelect
      value={current}
      onChange={(e) => onChange({ ...value, source: e.target.value } as AnyVariableValue)}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </VariableSelect>
  );
}
