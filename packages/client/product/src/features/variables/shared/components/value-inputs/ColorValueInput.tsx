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
  type PrimitiveVariableValue,
  asPureReference,
  containsReference,
} from '@repo/engine/variables';
import { ColorModifierEditor } from '@/features/editor/ui/values/color/ColorModifierEditor';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { VariableInput } from '@/features/editor/ui/values/VariableInput';

interface Props {
  value: PrimitiveVariableValue<'color'>;
  onChange: (value: PrimitiveVariableValue<'color'>) => void;
}

export function ColorValueInput({ value, onChange }: Props) {
  // Token with modifier — render base editor + modifier controls
  if (value.modifier) {
    return (
      <div className='flex flex-col gap-2'>
        <ColorValueInput
          value={{ type: 'color', source: value.source }}
          onChange={(nextBase) =>
            onChange({ ...value, source: nextBase.source })
          }
        />
        <ColorModifierEditor
          modifier={value.modifier}
          onChange={(mod) => onChange({ ...value, modifier: mod })}
          onRemove={() => onChange({ type: 'color', source: value.source })}
        />
      </div>
    );
  }

  const isRef = asPureReference(value.source) !== null;
  const isExpr = !isRef && containsReference(value.source);

  if (isRef || isExpr) {
    return (
      <VariableInput
        value={value.source}
        onChange={(e) => onChange({ type: 'color', source: e.target.value })}
      />
    );
  }

  return (
    <div className='flex flex-col gap-2'>
      <RawColorEditor value={value} onChange={onChange} />
      <button
        type='button'
        onClick={() => {
          onChange({
            type: 'color',
            source: value.source,
            modifier: { type: 'lighten', value: '0.2', space: 'srgb' },
          });
        }}
        className='self-start text-caption text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
      >
        + Modify
      </button>
    </div>
  );
}

/** Swatch + hex input for a literal color token. */
function RawColorEditor({
  value,
  onChange,
}: {
  value: PrimitiveVariableValue<'color'>;
  onChange: (value: PrimitiveVariableValue<'color'>) => void;
}) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  const rgba: RGBA = cssToRgba(value.source) ?? { r: 0, g: 0, b: 0, a: 1 };
  const paint: Paint = { type: 'solid', color: rgba };
  const hex = rgbaToHex8(rgba);

  function handleChange(nextPaint: Paint) {
    if (nextPaint.type !== 'solid') return;
    onChange({ type: 'color', source: rgbaToHex8(nextPaint.color) });
  }

  return (
    <div className='flex items-center gap-2'>
      <button
        type='button'
        aria-label='Edit variable color'
        className='flex shrink-0'
        onClick={(event) => setAnchorElement(event.currentTarget)}
      >
        <ColorSwatch paint={paint} size={24} />
      </button>
      <VariableInput
        className='flex-1'
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ type: 'color', source: rgbaToHex8(parsed) });
        }}
      />
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={paint}
          opacity={1}
          capabilities={RGBA_COLOR_PICKER}
          onChange={handleChange}
          onClose={() => setAnchorElement(null)}
        />
      )}
    </div>
  );
}
