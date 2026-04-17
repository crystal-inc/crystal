import type { TypedValue, VariableType } from '@repo/engine/variables';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  options: readonly string[];
}

export function SelectValueInput({ value, onChange, options }: Props) {
  const current = value.kind === 'raw' ? String(value.value) : options[0] ?? '';

  return (
    <select
      className="h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      value={current}
      onChange={(e) => onChange({ kind: 'raw', value: e.target.value })}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </select>
  );
}
