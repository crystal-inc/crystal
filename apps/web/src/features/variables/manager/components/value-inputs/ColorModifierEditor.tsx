import { useState } from 'react';
import { isRGBA, type Paint, type RGBA } from '@repo/paint';
import type { TypedValue, ColorOperation, ColorSpace } from '@repo/engine/variables';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { VARIABLE_INPUT_CLASS } from '@/features/variables/shared/constants';

type ColorModifierValue = {
  kind: 'modifier';
  base: TypedValue<'color'>;
  operation: ColorOperation;
};

interface ColorModifierEditorProps {
  /** Full modifier TypedValue. */
  value: ColorModifierValue;
  onChange: (next: ColorModifierValue) => void;
  onRemove: () => void;
}

const OPERATION_OPTIONS: Array<{ value: ColorOperation['type']; label: string }> = [
  { value: 'lighten', label: 'Lighten' },
  { value: 'darken', label: 'Darken' },
  { value: 'alpha', label: 'Alpha' },
  { value: 'mix', label: 'Mix' },
];

const SPACE_OPTIONS: Array<{ value: ColorSpace; label: string }> = [
  { value: 'srgb', label: 'sRGB' },
  { value: 'hsl', label: 'HSL' },
  { value: 'lch', label: 'LCH' },
  { value: 'p3', label: 'P3' },
];

const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

export function ColorModifierEditor({ value, onChange, onRemove }: ColorModifierEditorProps) {
  const op = value.operation;
  const amountValue = op.amount.kind === 'raw' ? (op.amount.value as number) : 0.2;

  function setOperationType(type: ColorOperation['type']) {
    if (type === 'mix') {
      onChange({
        ...value,
        operation: {
          type: 'mix',
          amount: op.amount,
          space: op.space,
          mixWith:
            op.type === 'mix'
              ? op.mixWith
              : { kind: 'raw', value: WHITE },
        },
      });
    } else {
      onChange({
        ...value,
        operation: { type, amount: op.amount, space: op.space },
      });
    }
  }

  function setAmount(n: number) {
    onChange({
      ...value,
      operation: {
        ...op,
        amount: { kind: 'raw', value: n },
      },
    });
  }

  function setSpace(space: ColorSpace) {
    onChange({ ...value, operation: { ...op, space } });
  }

  function setMixWith(mixWith: TypedValue<'color'>) {
    if (op.type !== 'mix') return;
    onChange({
      ...value,
      operation: { ...op, mixWith },
    });
  }

  return (
    <div className="flex flex-col gap-2 p-2 rounded-md border border-[var(--panel-separator)]">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wide text-[var(--foreground-muted)]">
          Modify
        </span>
        <button
          type="button"
          onClick={onRemove}
          className="text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
          title="Remove modifier"
        >
          Remove
        </button>
      </div>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 shrink-0 text-[var(--foreground-muted)]">Operation</span>
        <Select
          value={op.type}
          options={OPERATION_OPTIONS}
          onChange={(v) => setOperationType(v as ColorOperation['type'])}
        />
      </label>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 shrink-0 text-[var(--foreground-muted)]">Amount</span>
        <input
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={amountValue}
          onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
          className={`${VARIABLE_INPUT_CLASS} w-24`}
        />
      </label>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 shrink-0 text-[var(--foreground-muted)]">Space</span>
        <Select
          value={op.space}
          options={SPACE_OPTIONS}
          onChange={(v) => setSpace(v as ColorSpace)}
        />
      </label>

      {op.type === 'mix' && (
        <MixWithField value={op.mixWith} onChange={setMixWith} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mix-with color picker
// ---------------------------------------------------------------------------

/**
 * Color swatch + ColorPickerPopover for the `mixWith` field of a mix
 * modifier. Raw RGBA only — references/expressions stay editable via the
 * JSON tab until there's a picker for referenced colors.
 */
function MixWithField({
  value,
  onChange,
}: {
  value: TypedValue<'color'>;
  onChange: (next: TypedValue<'color'>) => void;
}) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const rawColor: RGBA = value.kind === 'raw' && isRGBA(value.value) ? value.value : WHITE;
  const paint: Paint = { type: 'solid', color: rawColor };

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange({ kind: 'raw', value: nextPaint.color });
  }

  return (
    <label className="flex items-center gap-2 text-[11px]">
      <span className="w-16 shrink-0 text-[var(--foreground-muted)]">With</span>
      <ColorSwatch
        paint={paint}
        size={18}
        onClick={(e) => setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect())}
      />
      {(value.kind === 'reference' || value.kind === 'expression') && (
        <span className="text-[10px] text-[var(--foreground-muted)] truncate">
          {value.kind === 'reference' ? `{${value.path}}` : value.expr}
        </span>
      )}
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
    </label>
  );
}
