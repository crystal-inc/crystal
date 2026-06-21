/**
 * Structured color-modifier control for a variable-bound color, surfaced inside
 * the property-panel's variable picker popover. Mirrors the variables manager's
 * `ColorValueInput` modifier UX, but writes the modifier onto the node's color
 * `valueSources` entry (not a variable definition).
 *
 * Reads the bound entry's current `modifier` off the SceneGraph node; every
 * change routes through the `setColorModifier` surface op (one labeled undo
 * step), which re-resolves the component paint so the swatch updates.
 *
 * Renders nothing when the target isn't bound (no entry) — the modifier is only
 * meaningful on a color that resolves through a variable.
 */

import type { BindingTarget, ColorModifier } from '@repo/engine/variables';
import { useNodeValueSources } from '@/features/editor/core/values/hooks';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { setColorModifier } from '@/features/editor/core/operations/values';
import { ColorModifierEditor } from './ColorModifierEditor';

interface BoundColorModifierControlProps {
  nodeId: string;
  target: BindingTarget;
}

/** Sensible starting modifier when the user adds one to a bound color. */
const DEFAULT_MODIFIER: ColorModifier = { type: 'lighten', value: '0.2', space: 'srgb' };

export function BoundColorModifierControl({ nodeId, target }: BoundColorModifierControlProps) {
  const sources = useNodeValueSources(nodeId);
  const entry = getBindingForTarget(sources, target);

  // Only a bound color carries a modifier slot.
  if (!entry || !entry.source) return null;

  const modifier = entry.modifier;

  function change(next: ColorModifier) {
    void setColorModifier({ nodeId, target, modifier: next });
  }

  function remove() {
    void setColorModifier({ nodeId, target, modifier: null });
  }

  if (!modifier) {
    return (
      <button
        type="button"
        onClick={() => change(DEFAULT_MODIFIER)}
        className="self-start text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
      >
        + Modify
      </button>
    );
  }

  return <ColorModifierEditor modifier={modifier} onChange={change} onRemove={remove} />;
}
