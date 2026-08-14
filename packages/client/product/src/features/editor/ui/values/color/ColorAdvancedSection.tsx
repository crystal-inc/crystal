/**
 * "Advanced" disclosure for the color picker popover — surfaces the structured
 * color modifier (darken / lighten / alpha / mix) on ANY solid color, both
 * variable-bound AND plain hex.
 *
 * A `Settings2` toggle (mirroring the property-panel Text section) reveals the
 * modifier UI:
 *
 *  - A four-option segmented control creates the chosen modifier immediately.
 *    For a PLAIN color it also passes the current resolved hex as `baseSource`;
 *    for a bound color the existing source entry is preserved.
 *  - `ColorModifierEditor` when a modifier exists — edits route through
 *    `setColorModifier` (one labeled undo step), which re-resolves the paint.
 *  - Remove drops the modifier (bound: keeps the binding entry; plain: drops the
 *    entry entirely, restoring a plain fill paint).
 *
 * Modifiers apply to SOLID colors only — for a gradient/image paint the section
 * renders nothing (the toggle is hidden upstream by the picker only mounting this
 * slot for color targets, but we guard here too).
 */

import { useState } from 'react';
import { Settings2 } from '@repo/ui-kit/icons';
import { WHITE, rgbaToHex8, type Paint } from '@repo/paint';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { BindingTarget, ColorModifier } from '@repo/engine/variables';
import { useNodeValueSources } from '@/features/editor/core/values/hooks';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { setColorModifier } from '@/features/editor/core/operations/values';
import { ColorModifierEditor } from './ColorModifierEditor';
import { ColorModifierTypeControl } from './ColorModifierTypeControl';

interface ColorAdvancedSectionProps {
  nodeId: string;
  target: BindingTarget;
  /** The current paint — used to derive the base hex when creating a modifier on a plain color. */
  paint: Paint;
}

const WHITE_HEX = rgbaToHex8(WHITE);

function modifierWithType(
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

export function ColorAdvancedSection({
  nodeId,
  target,
  paint,
}: ColorAdvancedSectionProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const sources = useNodeValueSources(nodeId);
  const entry = getBindingForTarget(sources, target);
  const modifier = entry?.modifier ?? null;

  // Modifiers only make sense for solid colors. A gradient/image paint with no
  // existing modifier shows nothing; if a modifier somehow exists we still let
  // the user remove it.
  if (paint.type !== 'solid' && !modifier) return null;

  function selectModifierType(type: ColorModifier['type']) {
    // For a plain color (no entry), pass the current resolved hex as baseSource
    // so the op creates `{ source: '<hex>', modifier }`. For a bound color the
    // entry exists and baseSource is ignored.
    const baseSource =
      paint.type === 'solid' ? rgbaToHex8(paint.color) : undefined;
    void setColorModifier({
      nodeId,
      target,
      modifier: modifierWithType(modifier, type),
      baseSource,
    });
  }

  function change(next: ColorModifier) {
    void setColorModifier({ nodeId, target, modifier: next });
  }

  function remove() {
    void setColorModifier({ nodeId, target, modifier: null });
  }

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
          title={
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
            onChange={selectModifierType}
          />
          {modifier && (
            <ColorModifierEditor
              modifier={modifier}
              onChange={change}
              onRemove={remove}
            />
          )}
        </div>
      )}
    </div>
  );
}
