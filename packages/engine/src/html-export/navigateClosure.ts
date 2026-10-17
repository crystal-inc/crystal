import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getExportConfig } from '../nodes/typeConfig/accessors';

/** The exporter's default visible-node bound. */
const DEFAULT_MAX_NODES = 100_000;

/**
 * Frames reachable from `rootIds` through enabled `navigate` behavior entries,
 * transitively, in discovery order. Each frame's whole subtree — including the
 * frame itself — is searched. A target is excluded when it is missing, frames
 * a document region rather than a node subtree (a slice), is a root or was
 * already collected, or sits inside a root or a collected frame (it is already
 * exported there). Expansion stops once `maxNodes` nodes have been visited and
 * returns what was found so far.
 */
export function collectNavigateClosure(
  graph: SceneGraphLike,
  rootIds: readonly string[],
  options: { readonly maxNodes?: number } = {},
): readonly string[] {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const included = new Set(rootIds);
  const collected: string[] = [];
  const queue = [...included];
  let visited = 0;

  const insideIncluded = (frameId: string): boolean => {
    const seen = new Set<string>([frameId]);
    let parent = graph.getNode(frameId)?.parentId ?? null;
    while (parent !== null && !seen.has(parent)) {
      if (included.has(parent)) return true;
      seen.add(parent);
      parent = graph.getNode(parent)?.parentId ?? null;
    }
    return false;
  };

  for (let head = 0; head < queue.length; head++) {
    const stack = [queue[head]!];
    while (stack.length) {
      if (visited >= maxNodes) return collected;
      const id = stack.pop()!;
      const node = graph.getNode(id);
      if (!node) continue;
      visited++;
      for (const entry of node.components.behavior?.entries ?? []) {
        const frameId = entry.enabled ? entry.navigate?.frameId : undefined;
        if (frameId === undefined || included.has(frameId)) continue;
        const target = graph.getNode(frameId);
        if (!target || getExportConfig(target).framing !== 'node-subtree')
          continue;
        if (insideIncluded(frameId)) continue;
        included.add(frameId);
        collected.push(frameId);
        queue.push(frameId);
      }
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
    }
  }
  return collected;
}
