import type { TypedValue, VariableType } from '@repo/engine/variables';
import { VARIABLE_INPUT_CLASS } from '@/features/variables/shared/constants';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  options: readonly string[];
}

export function SelectValueInput({ value, onChange, options }: Props) {
  const current = value.kind === 'raw' ? String(value.value) : options[0] ?? '';

  return (
    <select
      className={VARIABLE_INPUT_CLASS}
      value={current}
      onChange={(e) => onChange({ kind: 'raw', value: e.target.value })}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </select>
  );
}
