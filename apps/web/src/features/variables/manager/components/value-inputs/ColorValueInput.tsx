import { useState } from 'react';
import { rgbaToHex, hexToRgba, isRGBA, type Paint, type RGBA } from '@repo/paint';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import type { TypedValue } from '@repo/engine/variables';
import { VARIABLE_INPUT_CLASS } from '@/features/variables/shared/constants';
import { ColorModifierEditor } from './ColorModifierEditor';

interface Props {
  value: TypedValue<'color'>;
  onChange: (value: TypedValue<'color'>) => void;
}

const inputClass = `${VARIABLE_INPUT_CLASS} font-mono`;

export function ColorValueInput({ value, onChange }: Props) {
  // Modifier wraps another color TypedValue — render the base editor recursively,
  // then the modifier controls below.
  if (value.kind === 'modifier') {
    return (
      <div className="flex flex-col gap-2">
        <ColorValueInput
          value={value.base}
          onChange={(nextBase) => onChange({ ...value, base: nextBase })}
        />
        <ColorModifierEditor
          value={value}
          onChange={onChange}
          onRemove={() => onChange(value.base)}
        />
      </div>
    );
  }

  const baseEditor = renderBaseEditor(value, onChange);

  return (
    <div className="flex flex-col gap-2">
      {baseEditor}
      <button
        type="button"
        onClick={() => {
          onChange({
            kind: 'modifier',
            base: value,
            operation: {
              type: 'lighten',
              amount: { kind: 'raw', value: 0.2, expectedType: 'number' },
              space: 'srgb',
            },
          });
        }}
        className="self-start text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
      >
        + Modify
      </button>
    </div>
  );
}

function renderBaseEditor(
  value: Exclude<TypedValue<'color'>, { kind: 'modifier' }>,
  onChange: (value: TypedValue<'color'>) => void,
) {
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

  return <RawColorEditor value={value} onChange={onChange} />;
}

/** Swatch + hex input for a raw color TypedValue. Clicking the swatch opens the shared ColorPickerPopover. */
function RawColorEditor({
  value,
  onChange,
}: {
  value: { kind: 'raw'; value: unknown };
  onChange: (value: TypedValue<'color'>) => void;
}) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const rgba: RGBA = isRGBA(value.value) ? value.value : { r: 0, g: 0, b: 0, a: 1 };
  const paint: Paint = { type: 'solid', color: rgba };
  const hex = rgbaToHex(rgba);

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange({ kind: 'raw', value: nextPaint.color });
  }

  return (
    <div className="flex items-center gap-2">
      <ColorSwatch
        paint={paint}
        size={24}
        onClick={(e) => setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect())}
      />
      <input
        className={`${inputClass} flex-1`}
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ kind: 'raw', value: parsed });
        }}
      />
      {anchorRect && (
        <ColorPickerPopover
          paint={paint}
          opacity={1}
          onChange={handleChange}
          onClose={() => setAnchorRect(null)}
          anchorRect={anchorRect}
          solidOnly
        />
      )}
    </div>
  );
}
