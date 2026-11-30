import * as Y from 'yjs';
import { NODES } from '@repo/engine/scene';
import { PAGES } from './workspaceRoots';

export interface WorkspaceUpdateParts {
  /**
   * The next part, or `null` once the update is spent. A part holds at least
   * `minStructs` structs and never splits a scene node from its own fields: it
   * ends just before a node entry in a page's node map.
   */
  next(minStructs: number): Uint8Array | null;
}

/**
 * A V1 update of a workspace document read in parts that apply in order to the
 * same state the whole update gives, so a large remote write can be integrated
 * over several tasks. Node entries of pages already in `ydoc` are the boundaries;
 * a page that arrives with the update is not split.
 */
export function createWorkspaceUpdateParts(
  ydoc: Y.Doc,
  update: Uint8Array,
): WorkspaceUpdateParts {
  const nodeMaps = new Set<string>();
  for (const page of ydoc.getMap<Y.Map<unknown>>(PAGES).values()) {
    const item = (page.get(NODES) as Y.Map<unknown> | undefined)?._item;
    if (item) nodeMaps.add(`${item.id.client}:${item.id.clock}`);
  }
  const splitter = Y.createUpdateSplitter(update);
  const isBoundary = (struct: Y.Item | Y.GC): boolean => {
    if (!(struct instanceof Y.Item) || struct.parentSub === null) return false;
    const parent = struct.parent as unknown;
    return (
      parent instanceof Y.ID && nodeMaps.has(`${parent.client}:${parent.clock}`)
    );
  };
  return { next: (minStructs) => splitter.next(minStructs, isBoundary) };
}
