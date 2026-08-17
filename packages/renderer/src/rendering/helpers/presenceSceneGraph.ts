import type { WorldTransformCache } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { GesturePresence } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
} from '../../core/effectiveTransform';
import {
  liveGestureCandidates,
  type UnindexedNodeSearch,
} from './liveGestureCandidates';
import { projectedSceneGraph } from './projectedSceneGraph';

/**
 * Read-only SceneGraph projection of the LOCAL gesture in flight — the scene as
 * it is being DRAWN rather than as it was last committed.
 *
 * A gesture's in-flight values live in `PresenceProvider`, not in the graph, so
 * a question asked of the graph during a drag is answered about where the
 * element WAS. That is fine for anything that only needs the committed
 * document, and wrong for everything the user is looking at: while a drag is
 * running, "what is the pointer over?" and "what is outlined?" have to be the
 * same question, and the outline has always been drawn from presence.
 *
 * Rather than teaching each such consumer to merge presence itself — which is
 * how the two answers drifted apart in the first place — this projects the
 * merge ONCE, onto the graph surface every geometry helper already takes. A
 * caller hands the result to `hitTest`, `nodeWorldAffine`, `resolveSceneTarget`
 * or anything else that reads a `SceneGraphLike`, and gets the live answer with
 * no second statement of what "live" means.
 *
 * `projectAuthoredEditNode` is the one projection, shared with the hover
 * outline: the whole override lands on the node (a live corner-radius drag
 * changes how the shape is rounded, a live resize changes the size it is built
 * at) and the transform is decoded back to the node's PARENT-LOCAL box. Local
 * is what makes the composition work: `nodeWorldAffine` walks the same patched
 * ancestors, so a node carried by a dragged container is placed live without
 * carrying an override of its own, and the result equals
 * `resolveEffectiveWorldAffine` term for term.
 *
 * Topology is untouched — presence overrides components of nodes that already
 * exist, and never adds, removes or reparents one. Preview HIERARCHY is
 * `LocalScene`'s business, so a consumer that wants both composes
 * `effectiveSceneGraph` underneath this. Pointing deliberately does NOT: a hit
 * test over the overlay would return ghost ids, and a ghost has no identity
 * outside the overlay for a selection to hold or an outline to be measured
 * from. That boundary predates this change and is unmoved by it.
 *
 * LOCAL, and only local, because local is all that is DRAWN. Remote presence
 * reaches nothing that paints: `collectHoverChrome`, the selection collectors
 * and `PresenceModifierBridge` all read `getLocalPresence()`, while
 * `getRemotePresences()` feeds only dirty-marking. A collaborator's gesture is
 * therefore invisible on this client, and answering the pointer about a
 * position nothing draws would re-open the very split this closes — pointing at
 * an element the user cannot see. When remote gestures start being drawn they
 * arrive through the same reader the local one does, and the pointer follows
 * with no decision of its own to make.
 *
 * With NO gesture in flight the input graph is returned VERBATIM, so a consumer
 * that adopts this cannot change what it answers on an idle canvas — that
 * equivalence is structural rather than a thing to keep testing.
 */
export function presenceSceneGraph(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: GesturePresence | null,
): SceneGraphLike {
  if (presence === null || presence.overrides.size === 0) return graph;

  const frame = createEffectiveTransformFrame(presence);
  // A node the gesture does not name is returned untouched, and the check for
  // that is one lookup in the gesture's own small map. It matters because every
  // reader here walks the WHOLE scene through `getNode` — a hit test visits
  // every root in z-order — while a gesture names a handful of nodes, so the
  // overwhelming majority of these calls must cost nothing above the graph's
  // own read.
  //
  // The few that ARE named are memoized, which is what makes this projection
  // idempotent per id as `projectedSceneGraph` requires: two reads of the same
  // node cannot come back as two different boxes.
  const projected = new Map<string, BaseNode>();
  return projectedSceneGraph(graph, (id) => {
    const node = graph.getNode(id);
    if (node === undefined || !presence.overrides.has(id)) return node;
    const cached = projected.get(id);
    if (cached) return cached;
    const live = projectAuthoredEditNode(
      graph,
      worldTransformCache,
      node,
      presence,
      frame,
    );
    projected.set(id, live);
    return live;
  });
}

/** The scene as drawn, plus the search that finds what the index misfiles. */
export interface DrawnScene {
  readonly graph: SceneGraphLike;
  readonly unindexed: UnindexedNodeSearch | undefined;
}

/**
 * Everything a pointing question needs in order to be asked of the scene as it
 * is DRAWN: the graph above, and the stand-in index for the nodes a gesture has
 * carried away from where the real one files them.
 *
 * The two come back TOGETHER, from ONE reading of presence, because a graph
 * projected from one gesture frame and a candidate set built from another would
 * be the same two-pictures fault again in miniature. They are also useless
 * apart: the projection alone is never OFFERED the moved node, and the search
 * alone has nowhere to measure it.
 *
 * With nothing in flight the graph IS the input graph and the search is absent,
 * so pointing costs and answers exactly what it did before.
 */
export function drawnScene(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: GesturePresence | null,
): DrawnScene {
  const drawn = presenceSceneGraph(graph, worldTransformCache, presence);
  return { graph: drawn, unindexed: liveGestureCandidates(drawn, presence) };
}
