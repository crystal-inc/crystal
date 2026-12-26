import {
  isAutoFittingContainer,
  normalizeTransformForWrite,
} from '@repo/engine/nodes';
import type { Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import type { SharedEngineContext } from '../core/EnginePlugin';
import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import { movedNodeIds } from '../rendering/helpers/liveGestureCandidates';
import { autoLayoutWorldAffine } from '../render-core/chrome/AutoLayoutInsertionPreview';
import { flexFlowParent } from '../systems/sceneGeometry/flexFlow';
import { PreparedDragTranslation } from './gestures/NodeDragInteraction/PreparedDragTranslation';

/** Node id → the parent-local coordinates a write is about to put there. */
export type PendingMove = ReadonlyMap<
  string,
  { readonly x?: number; readonly y?: number }
>;

/** Shows where a move lands before the write that lands it. */
export interface PendingMovePreviewPort {
  /**
   * Draw `move`, then resolve once the canvas shows it without this thread:
   * the write may block. Call the returned release after the write, as a drag
   * drops its preview on commit. Null, with nothing drawn, when the canvas
   * cannot show the exact outcome as one translation.
   */
  show(move: PendingMove): Promise<(() => void) | null>;
}

/** Float noise between two members' deltas; far below a visible distance. */
const SAME_DELTA = 1e-6;

/**
 * The one translation `move` makes, or null when the canvas would draw
 * anything else for it: members that move apart, a position the write would
 * not store as is, one a layout or a parent's fit decides, a turned parent, a
 * member inside another member, or an element that is not in this scene.
 */
function sharedTranslation(
  source: SceneGraphLike,
  graph: SceneGraphLike,
  move: PendingMove,
): Point | null {
  let shared: Point | null = null;
  const parents = new Set<string>();
  for (const [id, target] of move) {
    const node = source.getNode(id);
    const drawn = graph.getNode(id)?.components.transform;
    if (!node || !drawn) return null;
    const { x, y } = node.components.transform;
    if (drawn.x !== x || drawn.y !== y || flexFlowParent(graph, id) !== null)
      return null;
    const landed = { x: target.x ?? x, y: target.y ?? y };
    const written = normalizeTransformForWrite(node.type, landed);
    if (written.x !== landed.x || written.y !== landed.y) return null;
    const delta: Point = { x: landed.x - x, y: landed.y - y };
    if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return null;
    shared ??= delta;
    if (
      Math.abs(delta.x - shared.x) > SAME_DELTA ||
      Math.abs(delta.y - shared.y) > SAME_DELTA
    )
      return null;
    if (node.parentId !== null) parents.add(node.parentId);
  }
  for (const id of parents) {
    const parent = graph.getNode(id);
    if (!parent || isAutoFittingContainer(parent)) return null;
    for (
      let ancestor: typeof parent | undefined = parent;
      ancestor;
      ancestor =
        ancestor.parentId === null
          ? undefined
          : graph.getNode(ancestor.parentId)
    ) {
      const { rotation, skew, flipHorizontal } = ancestor.components.transform;
      if (move.has(ancestor.id) || rotation || skew || flipHorizontal)
        return null;
    }
  }
  return shared && (shared.x !== 0 || shared.y !== 0) ? shared : null;
}

/**
 * Publish `move` through the channel a drag previews with, for this view
 * alone: peers receive the write itself. Returns the release, or null.
 */
export function publishPendingMove(
  context: SharedEngineContext,
  move: PendingMove,
): (() => void) | null {
  const { state, presence, localScene, worldTransformCache } = context;
  // A live gesture or preview owns the canvas; two would add up.
  if (
    presence.getLocalPresence() !== null ||
    !localScene.isEmpty(undefined, { normalOnly: true })
  )
    return null;
  const source = state.getGraph();
  const graph = effectiveSceneGraph(source, localScene);
  const delta = sharedTranslation(source, graph, move);
  if (!delta) return null;
  const starts = new Map<string, Point>();
  for (const id of move.keys()) {
    const { x, y } = worldTransformCache.get(graph, id);
    starts.set(id, { x, y });
  }
  const [primaryId, primaryStart] = starts.entries().next().value!;
  starts.delete(primaryId);
  const prepared = PreparedDragTranslation.prepare({
    graph,
    sourceGraph: source,
    sourceVersion: source.getVersion(),
    primaryId,
    primaryStart,
    otherStarts: starts,
    carriedIds: movedNodeIds(graph, move.keys()),
    autoLayoutAffine: (id) => autoLayoutWorldAffine(context, graph, id),
  });
  if (!prepared) return null;
  const { nodeIds, overrides, rigidTranslation } = prepared.project({
    x: primaryStart.x + delta.x,
    y: primaryStart.y + delta.y,
  }).presence;
  const gestureId = generateId();
  presence.setLocalPresence(
    { gestureId, kind: 'drag', nodeIds, overrides, rigidTranslation },
    null,
  );
  return () => {
    if (presence.getLocalPresence()?.gestureId === gestureId)
      presence.setLocalPresence(null);
    prepared.dispose();
  };
}
