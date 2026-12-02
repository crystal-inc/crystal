import type { SceneGraphLike } from '@repo/engine/scene';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';

/**
 * The nodes and child lists one derivation read, so a scene change invalidates
 * it only when it touches one of them. Recording stops with {@link stop}; the
 * returned view keeps answering live afterwards without recording.
 */
export class SceneReadRecorder {
  private readonly nodes = new Set<string>();
  private readonly childLists = new Set<string | null>();
  /** A whole-scene read: any change can matter. */
  private everything = false;
  private recording = true;

  /** `graph`, recording every node and child list read through it. */
  record(graph: SceneGraphLike): SceneGraphLike {
    const node = (id: string) => {
      if (this.recording) this.nodes.add(id);
      return graph.getNode(id);
    };
    const children = (parentId: string | null): readonly string[] => {
      const ids = graph.getChildIds(parentId);
      if (this.recording) {
        this.childLists.add(parentId);
        // A child that leaves is a change to what was read, under any parent.
        for (const id of ids) this.nodes.add(id);
      }
      return ids;
    };
    return projectedSceneGraph(graph, node, {
      getChildIds: children,
      getChildEntries: (parentId) => {
        children(parentId);
        return graph.getChildEntries(parentId);
      },
      getRootIds: () => children(null),
      getAllNodes: () => {
        if (this.recording) this.everything = true;
        return graph.getAllNodes();
      },
    });
  }

  stop(): void {
    this.recording = false;
  }

  /**
   * Whether a change to `ids` can change what was read. `parentOf` answers a
   * changed node's current parent, so an arrival in a read child list counts.
   */
  touches(
    ids: Iterable<string>,
    parentOf: (id: string) => string | null | undefined,
  ): boolean {
    if (this.everything) return true;
    for (const id of ids) {
      if (this.nodes.has(id)) return true;
      const parentId = parentOf(id);
      if (parentId !== undefined && this.childLists.has(parentId)) return true;
    }
    return false;
  }
}
