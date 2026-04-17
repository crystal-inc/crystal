import type { TypedValue, VariableType } from '@repo/engine/variables';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

export function NumberValueInput({ value, onChange }: Props) {
  const display =
    value.kind === 'reference' ? value.path :
    value.kind === 'expression' ? value.expr :
    String(value.value);

  function handleChange(raw: string) {
    const trimmed = raw.trim();

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      onChange({ kind: 'reference', path: trimmed.slice(1, -1), expectedType: 'number' });
      return;
    }

    const num = Number(trimmed);
    if (!Number.isNaN(num)) {
      onChange({ kind: 'raw', value: num });
    }
  }

  return (
    <input
      className="h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
      value={display}
      onChange={(e) => handleChange(e.target.value)}
    />
  );
}
