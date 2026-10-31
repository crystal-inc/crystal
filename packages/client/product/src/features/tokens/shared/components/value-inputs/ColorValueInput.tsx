import { useState, type AriaAttributes } from 'react';
import { rgbaToHex8, cssToRgba, type Paint, type RGBA } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import {
  type ColorModifier,
  type PrimitiveTokenValue,
  asPureReference,
  containsReference,
} from '@repo/engine/tokens';
import { ColorModifierAdvanced } from '@/features/editor/ui/values/color/ColorModifierAdvanced';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { TokenInput } from '@/features/editor/ui/values/TokenInput';
import { useResolvedColor } from '@/features/editor/core/values/hooks';

/**
 * A Token's colour is edited exactly like a node's: the modifier lives behind
 * the picker's own "Advanced" disclosure, not as a separate control beside the
 * field. It is the same thing in both places, so it is in the same place.
 */
const TOKEN_COLOR_PICKER = {
  ...RGBA_COLOR_PICKER,
  advanced: true,
} as const;

/** The text field's accessible name — see `ColorSourceInput`. */
const COLOR_SOURCE_LABEL = 'Color value';

interface Props extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  id?: string;
  allowModifiers?: boolean;
  value: PrimitiveTokenValue<'color'>;
  onChange: (value: PrimitiveTokenValue<'color'>) => void;
}

export function ColorValueInput({
  value,
  onChange,
  allowModifiers = true,
  ...accessibility
}: Props) {
  const isRef = asPureReference(value.source) !== null;
  const isExpr = !isRef && containsReference(value.source);

  // A referenced or computed colour has no swatch to OPEN — there is no literal
  // underneath for a picker to write back to — so its modifier has nowhere to
  // hide and stays beside the source text. It still gets a swatch to READ,
  // because "which colour is {palette.brand}?" is a question the form is
  // supposed to answer.
  if (isRef || isExpr) {
    return (
      <div className='flex flex-col gap-2'>
        <div className='flex items-center gap-2'>
          <ResolvedColorPreview value={value} />
          <ColorSourceInput
            value={value}
            onChange={onChange}
            className='flex-1'
            {...accessibility}
          />
        </div>
        {allowModifiers && (
          <ColorModifierAdvanced
            modifier={value.modifier ?? null}
            onChange={(modifier) => applyModifier(value, modifier, onChange)}
          />
        )}
      </div>
    );
  }

  return (
    <RawColorEditor
      value={value}
      onChange={onChange}
      allowModifiers={allowModifiers}
      {...accessibility}
    />
  );
}

/** Write a modifier onto the value, dropping the key entirely when removed. */
function applyModifier(
  value: PrimitiveTokenValue<'color'>,
  modifier: ColorModifier | null,
  onChange: (value: PrimitiveTokenValue<'color'>) => void,
) {
  onChange(
    modifier ? { ...value, modifier } : { type: 'color', source: value.source },
  );
}

/** Swatch + source field for a literal color token. */
function RawColorEditor({
  value,
  onChange,
  allowModifiers = true,
  ...accessibility
}: Props) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  const rgba: RGBA = cssToRgba(value.source) ?? { r: 0, g: 0, b: 0, a: 1 };
  const paint: Paint = { type: 'solid', color: rgba };

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange({ ...value, source: rgbaToHex8(nextPaint.color) });
  }

  return (
    <div
      className='flex min-w-0 flex-1 items-center gap-2'
      // While the picker is open, Escape closes the PICKER and nothing else:
      // it must not also dismiss the editor hosting this field. React bubbles
      // the picker's (portalled) keystrokes through here too.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || anchorElement === null) return;
        event.stopPropagation();
        setAnchorElement(null);
      }}
    >
      <button
        type='button'
        aria-label='Edit token color'
        className='flex shrink-0'
        onClick={(event) => setAnchorElement(event.currentTarget)}
      >
        {/* The picker's own value, so it is the BASE colour rather than the
         *  resolved one: picking seeds from what this swatch shows and writes
         *  back over `source`, so painting it with a modifier already applied
         *  would make the first click bake that modifier into the literal.
         *  What the Token finally produces is shown by its row and its chip. */}
        <ColorSwatch paint={paint} size={24} />
      </button>
      <ColorSourceInput
        value={value}
        onChange={onChange}
        className='flex-1'
        {...accessibility}
      />
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={paint}
          opacity={1}
          capabilities={allowModifiers ? TOKEN_COLOR_PICKER : RGBA_COLOR_PICKER}
          advanced={
            allowModifiers ? (
              <ColorModifierAdvanced
                modifier={value.modifier ?? null}
                onChange={(modifier) =>
                  applyModifier(value, modifier, onChange)
                }
              />
            ) : undefined
          }
          onChange={handleChange}
          onClose={() => setAnchorElement(null)}
        />
      )}
    </div>
  );
}

/**
 * The Token's colour SOURCE, as text — the one field for every way a colour
 * Token can be written.
 *
 * It used to be a hex field: it displayed `cssToRgba(source)` and committed
 * only what `hexToRgba` could parse, so typing `{palette.brand}` was discarded
 * without a word. That made a referenced colour Token unauthorable — the
 * reference arm above only ever rendered for a value that ALREADY was one, a
 * state the form could not reach — and it also made the field untypable, since
 * a half-finished `#ff` parses as nothing and the control snapped back.
 *
 * A draft fixes both: keystrokes are held, the commit runs on blur or Enter,
 * and a source that parses as neither a colour nor a reference is KEPT with the
 * reason attached rather than silently dropped.
 *
 * It carries its own `aria-label` because the "Value" label the switch wraps
 * around this control binds to the first labelable descendant, which is the
 * picker button — leaving the field with no accessible name at all.
 */
function ColorSourceInput({
  id,
  value,
  onChange,
  className,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: Props & { className?: string }) {
  const { error, bindings } = useDraftEditor<
    PrimitiveTokenValue<'color'>,
    string
  >({
    external: value,
    format: colorSourceText,
    parse: parseColorSource,
    onCommit: (source) => onChange({ ...value, source }),
  });

  return (
    <TokenInput
      id={id}
      className={className}
      aria-label={COLOR_SOURCE_LABEL}
      aria-invalid={invalid || error !== null || undefined}
      aria-describedby={describedBy}
      title={error ?? undefined}
      {...bindings}
    />
  );
}

/**
 * What the field shows when idle.
 *
 * A reference is shown VERBATIM — it is the thing the author wrote, and there
 * is no normal form of it to prefer. A literal is normalized to eight-digit
 * hex, alpha included, the same way a composite's colour part is. Anything that
 * is neither is also shown verbatim, so a typo stays on screen to be corrected
 * instead of being replaced by the black it does not mean.
 */
function colorSourceText(value: PrimitiveTokenValue<'color'>): string {
  if (containsReference(value.source)) return value.source;
  const rgba = cssToRgba(value.source);
  return rgba ? rgbaToHex8(rgba) : value.source;
}

/**
 * What the field accepts.
 *
 * References pass through untouched: the engine resolves them at read time, and
 * a colour Token's registry entry declares `reference` as one of the two things
 * it can be written as. Any CSS colour — a named one, `rgb(...)`, six-digit hex
 * — normalizes to eight digits. Everything else is refused with a reason the
 * field shows, which is the whole difference from the silent discard this
 * replaces.
 */
function parseColorSource(input: string): ParseResult<string> {
  const trimmed = input.trim();
  if (containsReference(trimmed)) return { ok: true, value: trimmed };
  const rgba = cssToRgba(trimmed);
  if (rgba) return { ok: true, value: rgbaToHex8(rgba) };
  return { ok: false, error: 'Not a colour or a {token} reference' };
}

/**
 * The colour a referenced or computed Token actually produces — read-only,
 * because there is no literal here for a picker to write back over.
 */
function ResolvedColorPreview({
  value,
}: {
  value: PrimitiveTokenValue<'color'>;
}) {
  const color = useResolvedColor(value);

  if (color?.kind === 'color') {
    // Named, because here the swatch IS the information. Everywhere else a hex
    // sits beside it and the swatch is decoration; in this form the source
    // field spells a reference, so without the name the resolved colour would
    // be visible to a sighted reader and to nobody else.
    return (
      <span
        role='img'
        aria-label={`Resolved color ${rgbaToHex8(color.rgba)}`}
        className='flex shrink-0'
      >
        <ColorSwatch paint={{ type: 'solid', color: color.rgba }} size={24} />
      </span>
    );
  }

  // Nothing resolved, so nothing is painted. A struck-through swatch says the
  // Token produces no colour; filling it with black would say it produces
  // black, which is the same lie in a new place. The reason is the accessible
  // name, so "no such Token" and "refers back to itself" are told apart by
  // anyone reading — pointer, screen reader or test.
  const reason = color?.reason ?? 'Not a colour Token';
  return (
    <span
      role='img'
      aria-label={`Unresolved color — ${reason}`}
      title={reason}
      className='h-6 w-6 shrink-0 rounded-[5px] border border-border'
      style={{
        background:
          'linear-gradient(to bottom right, transparent calc(50% - 1px), var(--foreground-muted) calc(50% - 1px), var(--foreground-muted) calc(50% + 1px), transparent calc(50% + 1px))',
      }}
    />
  );
}
