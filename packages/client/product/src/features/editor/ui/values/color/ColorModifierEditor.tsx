import { useState } from 'react';
import { cssToRgba, rgbaToHex8, type Paint, type RGBA } from '@repo/paint';
import {
  containsReference,
  type ColorModifier,
  type ColorSpace,
} from '@repo/engine/variables';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch } from '@repo/ui-kit/color';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import { VariableInput } from '@/features/editor/ui/values/VariableInput';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from './EditorColorPickerPopover';

interface ColorModifierEditorProps {
  modifier: ColorModifier;
  onChange: (next: ColorModifier) => void;
  onRemove: () => void;
}

const OPERATION_OPTIONS: Array<{
  value: ColorModifier['type'];
  label: string;
}> = [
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

export function ColorModifierEditor({
  modifier,
  onChange,
  onRemove,
}: ColorModifierEditorProps) {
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
    <div
      className='flex flex-col gap-1.5 rounded-lg p-2'
      style={{
        background:
          'color-mix(in srgb, var(--panel-input-bg) 70%, var(--panel-bg))',
      }}
    >
      <div className='flex h-7 items-center justify-between'>
        <span className='text-caption font-medium text-[var(--foreground-secondary)]'>
          Modify
        </span>
        <button
          type='button'
          onClick={onRemove}
          className='h-7 rounded-md px-2 text-caption text-[var(--foreground-muted)] transition-colors hover:bg-[var(--panel-bg)] hover:text-[var(--foreground)]'
          title='Remove modifier'
        >
          Remove
        </button>
      </div>

      <label className='grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 text-label'>
        <span className='text-[var(--foreground-muted)]'>Operation</span>
        <Select
          aria-label='Operation'
          value={modifier.type}
          options={OPERATION_OPTIONS}
          onChange={(v) => setOperationType(v as ColorModifier['type'])}
          className='w-full'
        />
      </label>

      <label className='grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 text-label'>
        <span className='text-[var(--foreground-muted)]'>Amount</span>
        <VariableInput
          {...bindings}
          aria-invalid={error !== null || undefined}
          title={error ?? 'Amount — number 0–1 or {variable} reference'}
          className={cn(
            'w-full bg-[var(--panel-bg)] text-right',
            error && 'ring-1 ring-red-400/60 focus:ring-red-400',
          )}
        />
      </label>

      <label className='grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 text-label'>
        <span className='text-[var(--foreground-muted)]'>Space</span>
        <Select
          aria-label='Space'
          value={modifier.space}
          options={SPACE_OPTIONS}
          onChange={(v) => setSpace(v as ColorSpace)}
          className='w-full'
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
  if (Number.isFinite(n) && n >= 0 && n <= 1)
    return { ok: true, value: trimmed };
  return {
    ok: false,
    error: 'Expected a number in 0–1 or a {variable} reference',
  };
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
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);

  const rawColor: RGBA = cssToRgba(colorSource) ?? { r: 1, g: 1, b: 1, a: 1 };
  const paint: Paint = { type: 'solid', color: rawColor };

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange(rgbaToHex8(nextPaint.color));
  }

  return (
    <label className='grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 text-label'>
      <span className='text-[var(--foreground-muted)]'>With</span>
      <div className='flex h-7 items-center rounded-md bg-[var(--panel-bg)] px-2'>
        <button
          type='button'
          aria-label='Edit modifier mix color'
          className='flex shrink-0'
          onClick={(event) => setAnchorElement(event.currentTarget)}
        >
          <ColorSwatch paint={paint} size={18} />
        </button>
      </div>
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={paint}
          opacity={1}
          capabilities={RGBA_COLOR_PICKER}
          onChange={handleChange}
          onClose={() => setAnchorElement(null)}
          // The modifier editor lives inside the variable-picker popover, whose
          // z-999 outside-click overlay would otherwise occlude this picker and
          // swallow every pointerdown. Render above it.
          stacking={{ surfaceZIndex: 1001, nestedOverlayZIndex: 1002 }}
        />
      )}
    </label>
  );
}
