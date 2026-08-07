import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SceneState } from '@/features/editor/core/stores/scene';
import { variantSizeToAdopt } from './variantSizeToAdopt';

/** An instance node, already narrowed by its caller's `hasComponent` guard. */
type InstanceNode = BaseNode & { components: Required<Pick<NodeComponents, 'instance'>> };

/**
 * Move an instance to a different variant — the ONE way `activeVariantId` is
 * written.
 *
 * Two controls switch variants: the manual variant picker, and a per-axis
 * dropdown whose value resolves to one. `variantSizeToAdopt` documents that
 * they must never disagree, because an instance may not end up a different size
 * depending on which control the designer reached for — and two hand-written
 * copies of the same four lines is precisely the shape in which they can.
 *
 * The swap and the resize are written together, so a caller running this inside
 * its transaction gets one undo entry for the whole switch.
 */
export function applyVariantSwitch(
  scene: Pick<SceneState, 'updateComponent'>,
  graph: Pick<SceneGraphLike, 'getNode'>,
  instance: InstanceNode,
  nextVariantId: string,
): void {
  const adopted = variantSizeToAdopt(
    graph,
    instance,
    instance.components.instance.activeVariantId,
    nextVariantId,
  );

  scene.updateComponent(instance.id, 'instance', { activeVariantId: nextVariantId });
  if (adopted !== null) {
    scene.updateComponent(instance.id, 'transform', adopted);
  }
}
