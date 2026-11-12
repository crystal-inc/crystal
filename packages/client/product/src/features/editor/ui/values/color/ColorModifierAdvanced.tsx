import { useState } from 'react';
import { Settings2 } from '@repo/ui-kit/icons';
import { WHITE, rgbaToHex8 } from '@repo/paint';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { ColorModifier } from '@repo/engine/tokens';
import { ColorModifierEditor } from './ColorModifierEditor';
import { ColorModifierTypeControl } from './ColorModifierTypeControl';

const WHITE_HEX = rgbaToHex8(WHITE);

/**
 * Carry as much of the current modifier across a type change as the new type
 * can hold. Switching darken -> lighten should keep the amount the user dialled
 * in; only `mix` needs a colour, and only when there wasn't one.
 */
export function modifierWithType(
  current: ColorModifier | null,
  type: ColorModifier['type'],
): ColorModifier {
  const value = current?.value ?? '0.2';
  const space = current?.space ?? 'srgb';
  if (type === 'mix') {
    return {
      type,
      value,
      space,
      color: current?.type === 'mix' ? current.color : WHITE_HEX,
    };
  }
  return { type, value, space };
}

interface ColorModifierAdvancedProps {
  modifier: ColorModifier | null;
  /** Emits the next modifier, or `null` to remove it. */
  onChange: (next: ColorModifier | null) => void;
}

/**
 * The "Advanced" disclosure inside a colour picker: a `Settings2` toggle
 * revealing the structured modifier (darken / lighten / alpha / mix).
 *
 * Purely presentational — it knows a modifier's SHAPE and nothing about where
 * that modifier is stored. A node's fill keeps it on a value-source entry and a
 * Token keeps it on the Token's own value; both are the same three controls,
 * and a designer should not be able to tell which one they are looking at.
 */
export function ColorModifierAdvanced({
  modifier,
  onChange,
}: ColorModifierAdvancedProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  return (
    <div className='flex flex-col gap-1.5'>
      <div className='flex h-7 items-center justify-between'>
        <span className='text-label font-medium text-foreground-secondary'>
          Advanced
        </span>
        <IconButton
          icon={Settings2}
          variant='compact'
          size={12}
          onClick={() => setShowAdvanced((v) => !v)}
          tooltip={
            showAdvanced
              ? 'Hide advanced color options'
              : 'Show advanced color options'
          }
          active={showAdvanced}
        />
      </div>

      {showAdvanced && (
        <div className='flex flex-col gap-1.5'>
          <ColorModifierTypeControl
            value={modifier?.type ?? null}
            onChange={(type) => onChange(modifierWithType(modifier, type))}
          />
          {modifier && (
            <ColorModifierEditor
              modifier={modifier}
              onChange={onChange}
              onRemove={() => onChange(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}
