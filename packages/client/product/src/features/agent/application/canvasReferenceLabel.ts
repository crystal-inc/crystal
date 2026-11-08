import type { CanvasReference } from '@repo/api-contracts';
import type { SceneGraph, WorkspaceDoc } from '@repo/workspace';

function findGraph(doc: WorkspaceDoc, nodeId: string): SceneGraph | undefined {
  return doc.getPages().find(({ sceneGraph }) => sceneGraph.getNode(nodeId))
    ?.sceneGraph;
}

export function readCanvasReferenceLabel(
  doc: WorkspaceDoc | null,
  reference: CanvasReference,
): string {
  const nodeId = reference.nodeIds[0];
  if (
    !doc ||
    (reference.source && reference.source.documentId !== doc.id) ||
    !nodeId ||
    reference.nodeIds.length !== 1
  )
    return reference.label;
  const node = findGraph(doc, nodeId)?.getNode(nodeId);
  return node ? node.name.trim() || node.id : reference.label;
}

/** Follow a concrete node across pages and undo. Watch only its graph while it exists. */
export function subscribeCanvasReferenceLabel(
  doc: WorkspaceDoc,
  nodeId: string,
  notify: () => void,
): () => void {
  const subscriptions = new Map<SceneGraph, () => void>();
  const rewire = () => {
    const owner = findGraph(doc, nodeId);
    // A move or undo may restore the ID after its removal has already published.
    const graphs = new Set(
      owner ? [owner] : doc.getPages().map((page) => page.sceneGraph),
    );
    for (const [graph, stop] of subscriptions) {
      if (graphs.has(graph)) continue;
      stop();
      subscriptions.delete(graph);
    }
    for (const graph of graphs) {
      if (!subscriptions.has(graph))
        subscriptions.set(graph, graph.subscribeNode(nodeId, onChange));
    }
  };
  const onChange = () => {
    rewire();
    notify();
  };
  rewire();
  const stopPages = doc.subscribePages(onChange);
  return () => {
    stopPages();
    for (const stop of subscriptions.values()) stop();
  };
}
