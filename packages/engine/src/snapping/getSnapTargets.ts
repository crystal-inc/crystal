import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { SnapTarget } from './types';
import { getNodeWorldBounds } from '../geometry/bounds';
import { isInertContainer } from '../nodes/typeConfig';

/**
 * The things a gesture may land on: the siblings and parent frames around a set
 * of nodes, minus a set it may not land on.
 *
 * TWO SETS, TWO QUESTIONS. `anchorIds` says WHERE TO LOOK — each anchor is
 * walked for its own siblings and its own parent, so the anchors decide which
 * region of the document is even considered. `excludeIds` says WHAT IS
 * DISQUALIFIED once found. They are separate parameters because they are
 * separate questions, and a node can legitimately be the answer to the first
 * without being the answer to the second.
 *
 * For a MOVE they coincide, and the default says so: the nodes being carried
 * are the nodes whose neighbourhood matters, and a node cannot snap to the
 * position it is being dragged out of. Pass one list.
 *
 * For a DUPLICATE they genuinely differ. The copies are carried away from
 * SOURCES that stand still, so the sources are where to look — and they are
 * also perfectly good targets, because "Option-drag a card, then line the copy
 * up with the original" is how an even row gets built. Pass the source ids and
 * an EMPTY exclude set. Nothing needs excluding: what is carried is a preview
 * ghost with no entry in this graph, so it can never come back as a target
 * however many copies are in flight.
 *
 * Inert containers are never targets, whatever set they are named in.
 *
 * One asymmetry is older than this split and is left standing rather than
 * silently changed: the SIBLING walk consults `excludeIds`, the PARENT walk
 * does not. An anchor's parent is therefore always a target, even when it is
 * itself named in the exclude set — which a multi-selection carrying both a
 * frame and one of its own children can produce.
 */
export function getSnapTargets(
  graph: SceneGraphLike,
  anchorIds: string[],
  excludeIds: readonly string[] = anchorIds,
): SnapTarget[] {
  const excludeSet = new Set(excludeIds);
  const targets: SnapTarget[] = [];
  const seenIds = new Set<string>();

  for (const anchorId of anchorIds) {
    const node = graph.getNode(anchorId);
    if (!node) continue;

    // Collect siblings
    const siblingNodes = node.parentId
      ? graph.getChildren(node.parentId)
      : graph.getRootIds().map((id) => graph.getNode(id)!);

    for (const sibling of siblingNodes) {
      if (excludeSet.has(sibling.id) || seenIds.has(sibling.id)) continue;
      if (isInertContainer(sibling)) continue;
      seenIds.add(sibling.id);
      targets.push({
        id: sibling.id,
        bounds: getNodeWorldBounds(graph, sibling.id),
      });
    }

    // Collect parent frame (skip ComponentSet — it's a logical container, not a snap target)
    if (node.parentId && !seenIds.has(node.parentId)) {
      const parent = graph.getNode(node.parentId);
      if (parent && !isInertContainer(parent)) {
        seenIds.add(node.parentId);
        targets.push({
          id: node.parentId,
          bounds: getNodeWorldBounds(graph, node.parentId),
        });
      }
    }
  }

  return targets;
}
