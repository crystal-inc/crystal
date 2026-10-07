import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
/**
 * The node-bound end of the colour picker's "Advanced" disclosure: the
 * structured colour modifier (darken / lighten / alpha / mix) on ANY solid
 * colour of a NODE, both token-bound and plain hex.
 *
 * The controls themselves live in `ColorModifierAdvanced`, which is shared with
 * the Token editor. This adapter supplies only the two ends that differ: it
 * reads the modifier off the node's value-source entry, and writes through
 * `setColorModifier` (one labeled undo step, which re-resolves the paint).
 *
 * Creating a modifier on a PLAIN colour passes the current resolved hex as
 * `baseSource`, so the op writes `{ source: '<hex>', modifier }`; for a bound
 * colour the entry already exists and the base is left alone. Removing keeps
 * the binding entry for a bound colour and drops it entirely for a plain one,
 * restoring a plain fill paint.
 *
 * Modifiers apply to SOLID colours only. For a gradient or image paint the
 * section renders nothing — the picker already withholds the slot for non-solid
 * paints, but an existing modifier stays removable rather than being stranded.
 */

import { rgbaToHex8, type Paint } from '@repo/paint';
import type { BindingTarget, ColorModifier } from '@repo/engine/tokens';
import { useNodeValueSources } from '@/features/editor/core/values/hooks';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { setColorModifier as setColorModifierRaw } from '@/features/editor/core/operations/values';
import { ColorModifierAdvanced } from './ColorModifierAdvanced';

interface ColorAdvancedSectionProps {
  nodeId: string;
  target: BindingTarget;
  /** The current paint — used to derive the base hex when creating a modifier on a plain color. */
  paint: Paint;
}

export function ColorAdvancedSection({
  nodeId,
  target,
  paint,
}: ColorAdvancedSectionProps) {
  const setColorModifier = useWorkspaceOperation(setColorModifierRaw);
  const sources = useNodeValueSources(nodeId);
  const entry = getBindingForTarget(sources, target);
  const modifier = entry?.modifier ?? null;

  if (paint.type !== 'solid' && !modifier) return null;

  const change = (next: ColorModifier | null) => {
    void setColorModifier({
      nodeId,
      target,
      modifier: next,
      baseSource: paint.type === 'solid' ? rgbaToHex8(paint.color) : undefined,
    });
  };

  return <ColorModifierAdvanced modifier={modifier} onChange={change} />;
}
