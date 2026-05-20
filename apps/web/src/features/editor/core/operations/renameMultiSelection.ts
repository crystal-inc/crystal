import type { SceneGraphLike } from '@repo/engine/scene';
import { getLayerTreeOrder } from '../utils/getLayerTreeOrder';

/**
 * Compute a `nodeId → name` map for a multi-selection rename pattern.
 *
 * Two pattern shapes:
 *  - `"Card %n of 3"` → `%n` is replaced with the 1-based DFS index per node.
 *  - `"Card"` (no `%n`) → auto-suffixed: `"Card 1"`, `"Card 2"`, …
 *
 * DFS order (`getLayerTreeOrder`) is the source of truth — independent of
 * how the selection was assembled (click order, marquee, etc.). The caller
 * wraps the resulting assignments in a single `doc.labeledTransact` so the
 * whole rename collapses to one undo step.
 */
export function renameMultiSelection(
  graph: SceneGraphLike,
  ids: readonly string[],
  pattern: string,
): Map<string, string> {
  const ordered = getLayerTreeOrder(graph, ids);
  const out = new Map<string, string>();
  const hasPlaceholder = pattern.includes('%n');
  ordered.forEach((id, i) => {
    const name = hasPlaceholder
      ? pattern.replaceAll('%n', String(i + 1))
      : `${pattern} ${i + 1}`;
    out.set(id, name);
  });
  return out;
}
