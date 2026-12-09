import type { BaseNode } from '../../nodes/types';
import type { CollectionKey } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';

/** The collection whose data a binding target controls, if any. */
export function bindingTargetCollection(
  target: BindingTarget,
): CollectionKey | null {
  switch (target.kind) {
    case 'fill':
      return 'fills';
    case 'stroke':
    case 'borderSide':
      return 'strokes';
    case 'effect':
      return 'effects';
    default:
      return null;
  }
}

/**
 * Maps a binding target to the collection + item key it addresses.
 * Returns `null` for targets that don't address a collection item
 * (transform, appearance, cornerRadius, text).
 *
 * `itemIndex` carries the target's transient positional hint (the property-panel
 * row's index) through to `ensureCollectionReferenceId`, so the referenceId
 * stamp can land on the exact item the panel is editing rather than the first
 * unstamped one. `undefined` when the caller didn't supply it (e.g. token
 * binding via the picker) — the helper then falls back to first-unstamped.
 */
export function targetCollectionLocator(
  target: BindingTarget,
): { collection: CollectionKey; itemKey: string; itemIndex?: number } | null {
  const collection = bindingTargetCollection(target);
  if (collection === null) return null;

  switch (target.kind) {
    case 'fill':
      return {
        collection,
        itemKey: target.fillKey,
        itemIndex: target.itemIndex,
      };
    case 'stroke':
      return {
        collection,
        itemKey: target.strokeKey,
        itemIndex: target.itemIndex,
      };
    case 'effect':
      return {
        collection,
        itemKey: target.effectKey,
        itemIndex: target.itemIndex,
      };
    default:
      return null;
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
    case 'fills':
      return node.components.fills?.fills ?? null;
    case 'strokes':
      return node.components.strokes?.strokes ?? null;
    case 'effects':
      return node.components.effects?.effects ?? null;
  }
}
