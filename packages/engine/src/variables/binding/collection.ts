import type { BaseNode } from '../../nodes/types';
import type { CollectionKey } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';

/**
 * Maps a binding target to the collection + item key it addresses.
 * Returns `null` for targets that don't address a collection item
 * (transform, appearance, cornerRadius, text).
 */
export function targetCollectionLocator(
  target: BindingTarget,
): { collection: CollectionKey; itemKey: string } | null {
  switch (target.kind) {
    case 'fill':   return { collection: 'fills',   itemKey: target.fillKey };
    case 'stroke': return { collection: 'strokes', itemKey: target.strokeKey };
    case 'effect': return { collection: 'effects', itemKey: target.effectKey };
    default:       return null;
  }
}

/**
 * Read the collection array off a node uniformly across fills/strokes/effects.
 * Returns `null` when the node doesn't have that component attached.
 */
export function readCollection(
  node: BaseNode,
  collection: CollectionKey,
): ReadonlyArray<{ referenceId?: string }> | null {
  switch (collection) {
    case 'fills':   return node.components.fills?.fills   ?? null;
    case 'strokes': return node.components.strokes?.strokes ?? null;
    case 'effects': return node.components.effects?.effects ?? null;
  }
}
