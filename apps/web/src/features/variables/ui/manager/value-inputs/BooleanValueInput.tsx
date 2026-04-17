import type { TypedValue } from '@repo/engine/variables';

interface Props {
  value: TypedValue<'boolean'>;
  onChange: (value: TypedValue<'boolean'>) => void;
}

export function BooleanValueInput({ value, onChange }: Props) {
  const checked = value.kind === 'raw' && value.value === true;

  return (
    <label className="flex items-center gap-2 h-7 cursor-pointer">
      <input
        type="checkbox"
        className="accent-[var(--foreground)]"
        checked={checked}
        onChange={(e) => onChange({ kind: 'raw', value: e.target.checked })}
      />
      <span className="text-[11px] text-[var(--foreground-muted)]">
        {checked ? 'true' : 'false'}
      </span>
    </label>
  );
}
