import { Tooltip } from '@repo/ui-kit/overlays';
import { useState } from 'react';
import {
  WHITE,
  cssToRgba,
  rgbaToHex8,
  type Paint,
  type RGBA,
} from '@repo/paint';
import {
  containsReference,
  type ColorModifier,
  type ColorSpace,
} from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch } from '@repo/ui-kit/color';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import { TokenInput } from '@/features/editor/ui/values/TokenInput';
import { TOKEN_PICKER_COLOR_PICKER_STACKING } from '@/shared/overlays/stacking';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from './EditorColorPickerPopover';

interface ColorModifierEditorProps {
  modifier: ColorModifier;
  onChange: (next: ColorModifier) => void;
  onRemove: () => void;
}

const SPACE_OPTIONS: Array<{ value: ColorSpace; label: string }> = [
  { value: 'srgb', label: 'sRGB' },
  { value: 'hsl', label: 'HSL' },
  { value: 'lch', label: 'LCH' },
  { value: 'p3', label: 'P3' },
];

const MODIFIER_FIELD_CLASS_NAME =
  'grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 text-label';

export function ColorModifierEditor({
  modifier,
  onChange,
  onRemove,
}: ColorModifierEditorProps) {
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
        <Tooltip text='Remove modifier'>
          <button
            type='button'
            onClick={onRemove}
            className='h-7 rounded-md px-2 text-caption text-[var(--foreground-muted)] transition-colors hover:bg-[var(--panel-bg)] hover:text-[var(--foreground)]'
          >
            Remove
          </button>
        </Tooltip>
      </div>

      <label className={MODIFIER_FIELD_CLASS_NAME}>
        <span className='text-[var(--foreground-muted)]'>Amount</span>
        <Tooltip
          description={error ?? 'Amount — number 0–1 or {token} reference'}
        >
          <TokenInput
            {...bindings}
            aria-invalid={error !== null || undefined}
            className={cn(
              'w-full bg-[var(--panel-bg)] text-right',
              error && 'ring-1 ring-danger/60 focus:ring-danger',
            )}
          />
        </Tooltip>
      </label>

      <label className={MODIFIER_FIELD_CLASS_NAME}>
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
 * Accepts a literal number in [0, 1] or a `{token}`/`$token` reference.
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
    error: 'Expected a number in 0–1 or a {token} reference',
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

  const rawColor: RGBA = cssToRgba(colorSource) ?? { ...WHITE };
  const paint: Paint = { type: 'solid', color: rawColor };

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange(rgbaToHex8(nextPaint.color));
  }

  return (
    <label className={MODIFIER_FIELD_CLASS_NAME}>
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
          // The modifier editor lives inside the token-picker popover, so
          // this nested picker must stay above its owning overlay.
          stacking={TOKEN_PICKER_COLOR_PICKER_STACKING}
        />
      )}
    </label>
  );
}
