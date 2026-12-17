import type { BaseNode } from '@repo/engine/nodes';
import {
  createSceneComponentCollector,
  visitSceneHierarchy,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
} from '@repo/engine/scene';
import type { InternalClipboardItem } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';

/** Capture the transitive set of component definitions as one parent-first forest per page. */
export function collectClipboardDefinitions(
  doc: WorkspaceDoc,
  pageId: string,
  items: readonly InternalClipboardItem[],
  sourceNodeIds: ReadonlyMap<string, string>,
) {
  let members: { pageId: string; node: BaseNode }[] = [];
  const compact = doc.compactDocument;
  // Built at most once per copy, and only for a reference no copied set resolves.
  let nodePages: ReturnType<WorkspaceDoc['createNodePageLookup']> | undefined;
  // Yjs page graphs can contain the same node ID.
  const forests = new Map<string, { roots: Set<string>; seen: Set<string> }>();
  let joinedRoots = false;
  const pending: { node: BaseNode; pageId: string }[] = [];
  const freezeSet = (reference: {
    pageId: string;
    nodeId: string;
  }): boolean => {
    const set = doc.componentIndex.resolveComponentSet(reference);
    if (!set) return false;
    const { pageId } = set.address;
    let forest = forests.get(pageId);
    if (!forest) {
      forest = { roots: new Set(), seen: new Set() };
      forests.set(pageId, forest);
    }
    const { roots, seen } = forest;
    if (seen.has(set.node.id)) return true;
    roots.add(set.node.id);
    visitSceneHierarchy([set.node.id], (id) => {
      if (seen.has(id)) {
        // Previously requested on its own. Its real parent is now captured too.
        if (roots.delete(id)) joinedRoots = true;
        return;
      }
      const node = set.scene.getNode(id);
      if (!node) return;
      seen.add(id);
      const entry = { node, pageId };
      pending.push(entry);
      members.push(entry);
      return set.scene.getChildIds(id);
    });
    return true;
  };
  for (const item of items) {
    if (item.kind === 'variant')
      freezeSet({ pageId, nodeId: item.componentSetId });
    else for (const node of item.nodes) pending.push({ node, pageId });
  }
  // Nested swaps resolve on the page of the nested layer. Keep all indexed
  // matches on page-local (Yjs) IDs. Compact IDs are unique across a file:
  // only the owning cold page needs a graph to register its component set.
  const visitedIds = new Set<string>();
  const visit = (contextPageId: string, id: string): void => {
    if (visitedIds.has(id)) return;
    visitedIds.add(id);
    if (compact) {
      if (freezeSet({ pageId: contextPageId, nodeId: id })) return;
      if (sourceNodeIds.has(id)) return; // A copied master already travels in the forest.
    }
    for (const owner of (nodePages ??= doc.createNodePageLookup())(id)) {
      const isSet = compact
        ? compact.isLive('node', id) &&
          compact.get('node', id, COMPONENT_SET_DEFAULT_VARIANT_ID) !==
            undefined
        : doc.componentRegistry.getComponentSetIds(owner).has(id);
      if (!isSet) continue;
      // A cold compact page builds its graph so its set can be resolved.
      doc.getPage(owner)?.sceneGraph.getNode(id);
      freezeSet({ pageId: owner, nodeId: id });
    }
  };
  const collect = createSceneComponentCollector({
    readNode: (pageId, id) => doc.getPage(pageId)!.sceneGraph.getNode(id),
    resolveSet: (address) =>
      doc.componentIndex.resolveComponentSet(address)?.address,
    visit,
    sourceNodeIds,
  });
  for (let index = 0; index < pending.length; index += 1) {
    const { node, pageId } = pending[index]!;
    collect(node, pageId);
  }

  if (joinedRoots) {
    members = [];
    for (const [pageId, { roots }] of forests) {
      const scene = doc.getPage(pageId)!.sceneGraph;
      visitSceneHierarchy(roots, (id) => {
        const node = scene.getNode(id);
        if (!node) return;
        members.push({ pageId, node });
        return scene.getChildIds(id);
      });
    }
  }
  return { members, visitedIds };
}
