import { useState } from 'react';
import { cssToRgba, rgbaToHex8, type Paint, type RGBA } from '@repo/paint';
import { containsReference, type ColorModifier, type ColorSpace } from '@repo/engine/variables';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import { VariableInput } from '@/features/editor/ui/values/VariableInput';

interface ColorModifierEditorProps {
  modifier: ColorModifier;
  onChange: (next: ColorModifier) => void;
  onRemove: () => void;
}

const OPERATION_OPTIONS: Array<{ value: ColorModifier['type']; label: string }> = [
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

const WHITE_HEX = '#ffffffff';

export function ColorModifierEditor({ modifier, onChange, onRemove }: ColorModifierEditorProps) {
  function setOperationType(type: ColorModifier['type']) {
    if (type === 'mix') {
      onChange({
        type: 'mix',
        value: modifier.value,
        space: modifier.space,
        color: modifier.type === 'mix' ? modifier.color : WHITE_HEX,
      });
    } else {
      onChange({ type, value: modifier.value, space: modifier.space });
    }
  }

  function setAmountSource(source: string) {
    onChange({ ...modifier, value: source });
  }

  function setSpace(space: ColorSpace) {
    onChange({ ...modifier, space });
  }

  function setMixColor(colorSource: string) {
    if (modifier.type !== 'mix') return;
    onChange({ ...modifier, color: colorSource });
  }

  const { error, bindings } = useDraftEditor<string>({
    external: modifier.value,
    parse: parseAmount,
    onCommit: setAmountSource,
  });

  return (
    <div className="flex flex-col gap-2 p-2 rounded-md border border-[var(--panel-separator)]">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-medium text-[var(--foreground-muted)]">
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
          aria-label="Operation"
          value={modifier.type}
          options={OPERATION_OPTIONS}
          onChange={(v) => setOperationType(v as ColorModifier['type'])}
        />
      </label>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 shrink-0 text-[var(--foreground-muted)]">Amount</span>
        <VariableInput
          {...bindings}
          aria-invalid={error !== null || undefined}
          title={error ?? 'Amount — number 0–1 or {variable} reference'}
          className={cn('w-24', error && 'ring-1 ring-red-400/60 focus:ring-red-400')}
        />
      </label>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 shrink-0 text-[var(--foreground-muted)]">Space</span>
        <Select
          aria-label="Space"
          value={modifier.space}
          options={SPACE_OPTIONS}
          onChange={(v) => setSpace(v as ColorSpace)}
        />
      </label>

      {modifier.type === 'mix' && (
        <MixWithField colorSource={modifier.color} onChange={setMixColor} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Amount parsing
// ---------------------------------------------------------------------------

/**
 * Accepts a literal number in [0, 1] or a `{variable}`/`$variable` reference.
 * Engine resolves the source string later — the picker only needs to confirm
 * shape so we don't store junk like "abc" as the modifier amount.
 */
function parseAmount(input: string): ParseResult<string> {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'Amount cannot be empty' };
  if (containsReference(trimmed)) return { ok: true, value: trimmed };
  const n = Number(trimmed);
  if (Number.isFinite(n) && n >= 0 && n <= 1) return { ok: true, value: trimmed };
  return { ok: false, error: 'Expected a number in 0–1 or a {variable} reference' };
}

// ---------------------------------------------------------------------------
// Mix-with color picker
// ---------------------------------------------------------------------------

function MixWithField({
  colorSource,
  onChange,
}: {
  colorSource: string;
  onChange: (source: string) => void;
}) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const rawColor: RGBA = cssToRgba(colorSource) ?? { r: 1, g: 1, b: 1, a: 1 };
  const paint: Paint = { type: 'solid', color: rawColor };

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange(rgbaToHex8(nextPaint.color));
  }

  return (
    <label className="flex items-center gap-2 text-[11px]">
      <span className="w-16 shrink-0 text-[var(--foreground-muted)]">With</span>
      <ColorSwatch
        paint={paint}
        size={18}
        onClick={(e) => setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect())}
      />
      {anchorRect && (
        <ColorPickerPopover
          paint={paint}
          opacity={1}
          onChange={handleChange}
          onClose={() => setAnchorRect(null)}
          anchorRect={anchorRect}
          solidOnly
          // The modifier editor lives inside the variable-picker popover, whose
          // z-999 outside-click overlay would otherwise occlude this picker and
          // swallow every pointerdown. Render above it.
          className="z-[1001]"
        />
      )}
    </label>
  );
}
