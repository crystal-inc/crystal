import type { TypedValue, VariableType } from '@repo/engine/variables';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

export function StringValueInput({ value, onChange }: Props) {
  const display =
    value.kind === 'raw' ? String(value.value) :
    value.kind === 'reference' ? value.path :
    value.expr;

  return (
    <input
      className="h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      value={display}
      onChange={(e) => onChange({ kind: 'raw', value: e.target.value })}
    />
  );
}
