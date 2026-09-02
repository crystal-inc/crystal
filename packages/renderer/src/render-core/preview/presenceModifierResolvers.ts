import { getParentWorldOffset, getWorldTransform } from '@repo/engine/geometry';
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
 * How the live renderer answers the bridge's four questions about a node.
 *
 * WHICH SCENE EACH ONE READS IS THE WHOLE CONTENT OF THIS MODULE, and the
 * dividing line is not the committed graph versus the overlay — it is what the
 * gesture asking the question can be pointing at.
 *
 * `baseLocalBox` and `bodyParentOffset` are read for a DRAG, and a drag can
 * carry something that exists ONLY as a `LocalScene` ghost: an Option-drag
 * projects its copies as ghosts and then carries them by presence override,
 * exactly as a Move carries a real node. Both therefore read the EFFECTIVE
 * scene. That is also the stricter statement of the rule these two already
 * lived under: they must agree with what `DeltaSerializerV2` mirrored, and the
 * serializer walks `mergedEntries(localScene)` — the effective scene — never the
 * committed graph. A resolver that misses a ghost makes the bridge emit no
 * modifier at all for it, and the copy is painted at the position it was
 * serialized at, which is on top of the source it was cloned from.
 *
 * `baseWorldTransform` and `committedParentOffset` are read ONLY for `resize` /
 * `rotate` / `scale` (see `resolveOne`), and those gestures transform the
 * SELECTION — committed nodes with ids in the graph. No ghost reaches them, and
 * `committedParentOffset` is by name and by contract the COMMITTED parent's
 * offset: it is the transport frame the hybrid override was encoded against,
 * which is why it is kept separate from `bodyParentOffset` in the first place.
 * Both stay on the committed graph deliberately.
 *
 * Extracted from `RenderCoreGraphBinding` so a test can drive the resolvers the
 * live renderer actually installs. Restating them in a test fixture is what let
 * the ghost-blind lookup above survive a suite that asserted every upstream
 * stage of the same gesture.
 */
export function createPresenceModifierResolvers(
  graph: SceneGraphLike,
  localScene: LocalScene,
): PresenceModifierResolvers {
  return {
    baseLocalBox: (id) => {
      const node = localScene.getEffectiveNode(id);
      if (!node) return undefined;
      const transform = node.components.transform;
      return {
        x: transform.x,
        y: transform.y,
        width: transform.width,
        height: transform.height,
        rotation: transform.rotation,
        // `skew` / `flipHorizontal` are optional on the component and
        // absent on a node the model never sheared or mirrored; the
        // override falls back to these, so they must be the neutral
        // values rather than `undefined`.
        skew: transform.skew ?? 0,
        flipHorizontal: transform.flipHorizontal ?? false,
      };
    },
    bodyParentOffset: (id) => effectiveBodyParentOffset(graph, localScene, id),
    baseWorldTransform: (id) =>
      graph.getNode(id) ? getWorldTransform(graph, id) : undefined,
    committedParentOffset: (id) =>
      getParentWorldOffset(graph, graph.getNode(id)?.parentId ?? null),
  };
}
