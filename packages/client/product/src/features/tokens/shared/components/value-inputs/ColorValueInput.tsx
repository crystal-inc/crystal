import { useState } from 'react';
import {
  rgbaToHex8,
  hexToRgba,
  cssToRgba,
  type Paint,
  type RGBA,
} from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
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

/**
 * A Token's colour is edited exactly like a node's: the modifier lives behind
 * the picker's own "Advanced" disclosure, not as a separate control beside the
 * field. It is the same thing in both places, so it is in the same place.
 */
const TOKEN_COLOR_PICKER = {
  ...RGBA_COLOR_PICKER,
  advanced: true,
} as const;

interface Props {
  value: PrimitiveTokenValue<'color'>;
  onChange: (value: PrimitiveTokenValue<'color'>) => void;
}

export function ColorValueInput({ value, onChange }: Props) {
  const isRef = asPureReference(value.source) !== null;
  const isExpr = !isRef && containsReference(value.source);

  // A referenced or computed colour has no swatch to open, so its modifier has
  // nowhere to hide — it stays beside the source text.
  if (isRef || isExpr) {
    return (
      <div className='flex flex-col gap-2'>
        <TokenInput
          value={value.source}
          onChange={(e) => onChange({ type: 'color', source: e.target.value })}
        />
        <ColorModifierAdvanced
          modifier={value.modifier ?? null}
          onChange={(modifier) => applyModifier(value, modifier, onChange)}
        />
      </div>
    );
  }

  return <RawColorEditor value={value} onChange={onChange} />;
}

/** Write a modifier onto the value, dropping the key entirely when removed. */
function applyModifier(
  value: PrimitiveTokenValue<'color'>,
  modifier: ColorModifier | null,
  onChange: (value: PrimitiveTokenValue<'color'>) => void,
) {
  onChange(
    modifier
      ? { ...value, modifier }
      : { type: 'color', source: value.source },
  );
}

/** Swatch + hex input for a literal color token. */
function RawColorEditor({
  value,
  onChange,
}: {
  value: PrimitiveTokenValue<'color'>;
  onChange: (value: PrimitiveTokenValue<'color'>) => void;
}) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  const rgba: RGBA = cssToRgba(value.source) ?? { r: 0, g: 0, b: 0, a: 1 };
  const paint: Paint = { type: 'solid', color: rgba };
  const hex = rgbaToHex8(rgba);

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange({ ...value, source: rgbaToHex8(nextPaint.color) });
  }

  return (
    <div className='flex items-center gap-2'>
      <button
        type='button'
        aria-label='Edit token color'
        className='flex shrink-0'
        onClick={(event) => setAnchorElement(event.currentTarget)}
      >
        <ColorSwatch paint={paint} size={24} />
      </button>
      <TokenInput
        className='flex-1'
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ ...value, source: rgbaToHex8(parsed) });
        }}
      />
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={paint}
          opacity={1}
          capabilities={TOKEN_COLOR_PICKER}
          advanced={
            <ColorModifierAdvanced
              modifier={value.modifier ?? null}
              onChange={(modifier) => applyModifier(value, modifier, onChange)}
            />
          }
          onChange={handleChange}
          onClose={() => setAnchorElement(null)}
        />
      )}
    </div>
  );
}
