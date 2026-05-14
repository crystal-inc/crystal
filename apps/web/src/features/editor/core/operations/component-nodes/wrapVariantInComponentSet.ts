import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { useSceneStore } from '@/features/editor/core/stores/scene';

type SceneStore = ReturnType<typeof useSceneStore.getState>;

/**
 * Wraps a variant `BaseNode` in a synthetic engine ComponentSet — matches the
 * editor's invariant that every variant lives inside a Set (see `createComponent`).
 * Mutates the variant's `parentId` and `transform`; returns the new Set node.
 *
 * Used by the Figma importer when a standalone Figma COMPONENT/SYMBOL has no
 * surrounding COMPONENT_SET in the source `.fig`. Operates on plain BaseNodes
 * (no SceneGraph dependency) so it runs pre-scene-construction.
 *
 * Runtime equivalent for live SceneGraph mutations: `applyComponentSetWrapFlags`.
 */
export function wrapVariantInComponentSet(variant: BaseNode): BaseNode {
  const t = variant.components.transform;
  const synthetic = createNode('frame', {
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
  });
  synthetic.name = 'variant-set';
  synthetic.parentId = variant.parentId;
  synthetic.components.componentSet = { defaultVariantId: variant.id };
  synthetic.components.component = { isComponent: true };
  synthetic.components.children = { clipContent: false };

  variant.parentId = synthetic.id;
  variant.components.transform = { ...t, x: 0, y: 0 };

  return synthetic;
}

/**
 * Applies the engine flags that turn an existing (set, variant) frame pair
 * into a ComponentSet wrapping a variant — the same set of flags that
 * `wrapVariantInComponentSet` would write, but routed through scene-store
 * mutations so undo/CRDT/observers see the change.
 *
 * Used by `createComponent` after `wrapInFrame` has produced the outer frame.
 */
export function applyComponentSetWrapFlags(
  scene: SceneStore,
  setId: string,
  variantId: string,
): void {
  scene.updateComponent(setId, 'children', { clipContent: false });
  scene.updateComponent(setId, 'componentSet', { defaultVariantId: variantId });
  scene.updateComponent(setId, 'component', { isComponent: true });
  scene.updateComponent(variantId, 'component', { isComponent: true });
}
