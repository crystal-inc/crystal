import { generateId } from '@repo/shared/utils/id';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { CompositeBindingLeg } from './types';

/**
 * BoxShadow composite — fans out to the FIRST effect's offset/blur/spread/
 * color slots.
 *
 *   Sub-field → target
 *   ─────────────────────────────────────
 *   color     → effect[0].color
 *   blur      → effect[0].radius        (renderer name: `radius`)
 *   x         → effect[0].offsetX
 *   y         → effect[0].offsetY
 *   spread    → effect[0].spread
 *   type      → SKIP (innerShadow vs dropShadow is an enum without an atomic
 *               binding — set on the effect at apply time, not via binding)
 *
 * Multi-shadow values (`BoxShadowValue[]`) collapse to the first entry —
 * Tokens Studio creates one effect per shadow in the array, but our
 * effects collection isn't grown by binding (consistent with border's
 * "first item only" model). Multi-effect support would require auto-
 * inserting effect rows from the resolved array — open question, deferred.
 *
 * Returns an empty plan when the node has no effect.
 */
export function planBoxShadowBindings(node: BaseNode): CompositeBindingLeg[] {
  if (!hasComponent(node, 'effects')) return [];
  const effect = node.components.effects.effects[0];
  if (!effect) return [];

  const effectKey = effect.referenceId ?? generateId();
  return [
    { target: { kind: 'effect', effectKey, field: 'color' }, subField: 'color' },
    { target: { kind: 'effect', effectKey, field: 'radius' }, subField: 'blur' },
    { target: { kind: 'effect', effectKey, field: 'offsetX' }, subField: 'x' },
    { target: { kind: 'effect', effectKey, field: 'offsetY' }, subField: 'y' },
    { target: { kind: 'effect', effectKey, field: 'spread' }, subField: 'spread' },
  ];
}
