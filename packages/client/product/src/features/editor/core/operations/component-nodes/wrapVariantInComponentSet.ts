import { createNode, type BaseNode } from '@repo/engine/nodes';
import { applyComponentSetWrap } from '@repo/engine/scene';
import type { SceneState } from '@/features/editor/core/stores/scene';

/**
 * Wraps a variant `BaseNode` in a synthetic engine ComponentSet — matches the
 * editor's invariant that every variant lives inside a Set (see `createComponent`).
 * Mutates the variant's `parentId` and `transform`; returns the new Set node.
 *
 * Used by the .fig importer when a standalone COMPONENT/SYMBOL has no
 * surrounding COMPONENT_SET in the source file. Operates on plain BaseNodes
 * (no SceneGraph dependency) so it runs pre-scene-construction.
 *
 * Runtime equivalent for live SceneGraph mutations: `applyComponentSetWrapFlags`.
 */
export function wrapVariantInComponentSet(variant: BaseNode): BaseNode {
  const t = variant.components.transform;
  // The Set takes the variant's placement WHOLE. Enumerating the fields is what
  // makes this copy go stale the moment the transform gains one — it had already
  // silently dropped `skew`, which would have left the Set upright around a
  // sheared variant. A spread copies whatever the component holds, today and
  // after the next field.
  const synthetic = createNode('frame', { transform: { ...t } });
  synthetic.name = 'variant-set';
  synthetic.parentId = variant.parentId;
  // A ComponentSet is an organizational container (rendered as a dashed
  // outline), never a filled surface. `createNode('frame')` seeds a default
  // white fill — drop it so the synthetic Set doesn't paint an opaque white
  // square behind the wrapped variant (visible on every imported icon).
  if (synthetic.components.fills) synthetic.components.fills = { fills: [] };

  const nodesById: Record<string, BaseNode> = {
    [synthetic.id]: synthetic,
    [variant.id]: variant,
  };
  applyComponentSetWrap(synthetic.id, variant.id, (id, key, value) => {
    const node = nodesById[id];
    if (node) node.components[key] = value;
  });

  variant.parentId = synthetic.id;
  variant.components.transform = { ...t, x: 0, y: 0 };

  return synthetic;
}

/**
 * Applies the engine flags that turn an existing (set, variant) frame pair
 * into a ComponentSet wrapping a variant — the same flags that
 * `wrapVariantInComponentSet` writes, but routed through scene-store
 * mutations so undo/CRDT/observers see the change.
 *
 * Used by `createComponent` after `wrapInContainer` has produced the outer frame.
 */
export function applyComponentSetWrapFlags(
  scene: Pick<SceneState, 'updateComponent'>,
  setId: string,
  variantId: string,
): void {
  applyComponentSetWrap(setId, variantId, (id, key, value) =>
    scene.updateComponent(id, key, value),
  );
}
