import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA } from '@repo/paint';
import type { TypedValue } from '@repo/engine/variables';

interface Props {
  value: TypedValue<'color'>;
  onChange: (value: TypedValue<'color'>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono';

export function ColorValueInput({ value, onChange }: Props) {
  if (value.kind === 'reference') {
    return (
      <input
        className={inputClass}
        value={value.path}
        onChange={(e) =>
          onChange({ kind: 'reference', path: e.target.value, expectedType: 'color' })
        }
      />
    );
  }

  if (value.kind === 'expression') {
    return (
      <input
        className={inputClass}
        value={value.expr}
        onChange={(e) =>
          onChange({ kind: 'expression', expr: e.target.value, expectedType: 'color' })
        }
      />
    );
  }

  const hex = isRGBA(value.value) ? rgbaToHex(value.value) : '#000000';

  return (
    <div className="flex items-center gap-2">
      <span
        className="w-6 h-6 rounded-md border border-[var(--panel-separator)] shrink-0"
        style={{ backgroundColor: isRGBA(value.value) ? rgbaToCss(value.value) : '#000' }}
      />
      <input
        className={`${inputClass} flex-1`}
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ kind: 'raw', value: parsed });
        }}
      />
    </div>
  );
}
