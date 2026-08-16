import type { PrimitiveTokenValue } from '@repo/engine/variables';

interface Props {
  value: PrimitiveTokenValue<'boolean'>;
  onChange: (value: PrimitiveTokenValue<'boolean'>) => void;
}

export function BooleanValueInput({ value, onChange }: Props) {
  const checked = value.source === 'true';

  return (
    <label className="flex items-center gap-2 h-7 cursor-pointer">
      <input
        type="checkbox"
        className="accent-[var(--foreground)]"
        checked={checked}
        onChange={(e) => onChange({ type: 'boolean', source: e.target.checked ? 'true' : 'false' })}
      />
      <span className="text-label text-[var(--foreground-muted)]">
        {checked ? 'true' : 'false'}
      </span>
    </label>
  );
}
