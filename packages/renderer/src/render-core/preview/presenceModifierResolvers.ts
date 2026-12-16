import type { TransformComponent } from '@repo/engine/nodes';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';
import { getWorldTransform } from '@repo/engine/geometry';
import { transportParentOffset } from '../../core/effectiveTransform';
import type { LocalScene, SceneGraphLike } from '@repo/engine/scene';
import type {
  BaseLocalBoxResolver,
  BaseWorldTransformResolver,
  BodyParentOffsetResolver,
  CommittedParentOffsetResolver,
} from './PresenceModifierBridge';
import { effectiveBodyParentOffset } from './effectiveBodyParentOffset';

/**
 * The four lookups {@link createPresenceModifierBridge} resolves an override
 * through, in the order it takes them.
 */
export interface PresenceModifierResolvers {
  readonly baseLocalBox: BaseLocalBoxResolver;
  readonly bodyParentOffset: BodyParentOffsetResolver;
  readonly baseWorldTransform: BaseWorldTransformResolver;
  readonly committedParentOffset: CommittedParentOffsetResolver;
}

/**
 * The live renderer's answers to the bridge's four questions. `baseLocalBox` and
 * `bodyParentOffset` read the EFFECTIVE scene because a drag can carry a ghost;
 * Wire layout supplies the actual mirrored boxes; the other two lookups serve
 * resize/rotate/scale on committed nodes only.
 */
export function createPresenceModifierResolvers(
  graph: SceneGraphLike,
  localScene: LocalScene,
  wireTransform?: (id: string) => Readonly<TransformComponent> | undefined,
): PresenceModifierResolvers {
  const effective = effectiveSceneGraph(graph, localScene);
  // Wire-only layout can change both the carried box and an ancestor's origin.
  // Read the same projection for both sides of the world-to-local conversion.
  const mirrored = wireTransform
    ? projectedSceneGraph(effective, (id) => {
        const node = effective.getNode(id);
        const transform = wireTransform(id);
        return node && transform
          ? { ...node, components: { ...node.components, transform } }
          : node;
      })
    : effective;
  return {
    baseLocalBox: (id) => {
      const node = mirrored.getNode(id);
      if (!node) return undefined;
      const transform = node.components.transform;
      return {
        x: transform.x,
        y: transform.y,
        width: transform.width,
        height: transform.height,
        rotation: transform.rotation,
        // The override falls back to these, so they must be neutral, not `undefined`.
        skew: transform.skew ?? 0,
        flipHorizontal: transform.flipHorizontal ?? false,
      };
    },
    bodyParentOffset: (id) =>
      effectiveBodyParentOffset(mirrored, localScene, id),
    baseWorldTransform: (id) =>
      graph.getNode(id) ? getWorldTransform(graph, id) : undefined,
    committedParentOffset: (id) => transportParentOffset(graph, id),
  };
}
