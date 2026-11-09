import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import type { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import type { AiPromptEditorHandle } from './AiPromptEditor';

function observeDocument(
  composer: () => AiPromptEditorHandle | null,
  document: WorkspaceDoc,
) {
  let removalPending = false;
  let stopGraphs: (() => void)[] = [];
  const prune = () => {
    const graphs = document.getPages().map((page) => page.sceneGraph);
    composer()?.pruneCanvasReferences(document.id, (id) => {
      for (const graph of graphs) {
        const node = graph.getNode(id);
        if (node) return node.name.trim() || node.id;
      }
      return undefined;
    });
  };
  const observePages = () => {
    stopGraphs.forEach((stop) => stop());
    stopGraphs = document.getPages().map(({ sceneGraph }) =>
      sceneGraph.subscribeStructure(({ removed }) => {
        if (removed.length) removalPending = true;
      }),
    );
  };
  const stopPages = document.subscribePages(() => {
    observePages();
    removalPending = true;
  });
  const stopRevision = document.subscribeRevision(() => {
    if (!removalPending) return;
    removalPending = false;
    // Read after the whole commit: moving between pages is not deletion.
    prune();
  });
  observePages();
  prune();
  return () => {
    stopGraphs.forEach((stop) => stop());
    stopPages();
    stopRevision();
  };
}

/** Draft validity follows open documents, independently of command focus. */
export function connectCanvasReferencePruning(
  composer: () => AiPromptEditorHandle | null,
  main: CanvasViewStatePorts,
  space?: ReturnType<typeof createEditorSpace>,
  mainDocument?: WorkspaceDoc | null,
) {
  const subscriptions = new Map<WorkspaceDoc, () => void>();
  const connect = () => {
    const documents = new Set<WorkspaceDoc>();
    if (mainDocument) documents.add(mainDocument);
    for (const view of space?.getViews() ?? []) {
      if (view.signal.aborted) continue;
      const session = view.canvasSession?.();
      if (session?.binding.isCurrent()) documents.add(session.binding.document);
    }
    for (const [document, stop] of subscriptions) {
      if (documents.has(document)) continue;
      stop();
      subscriptions.delete(document);
    }
    for (const document of documents) {
      if (!subscriptions.has(document))
        subscriptions.set(document, observeDocument(composer, document));
    }
  };
  let stopFallback: (() => void) | undefined;
  const observeFallback = () => {
    stopFallback?.();
    if (mainDocument) return;
    const graph = main.scene.getState().graph;
    const prune = () =>
      composer()?.pruneCanvasReferences(undefined, (id) => {
        const node = graph?.getNode(id);
        return node ? node.name.trim() || node.id : undefined;
      });
    stopFallback = graph?.subscribeStructure(({ removed }) => {
      if (removed.length) prune();
    });
    if (graph) prune();
  };
  const stopScene = main.scene.subscribe((next, previous) => {
    if (next.attachmentToken !== previous.attachmentToken) observeFallback();
  });
  const stopSpace = space?.subscribe(connect);
  connect();
  observeFallback();
  return () => {
    stopSpace?.();
    stopScene();
    stopFallback?.();
    subscriptions.forEach((stop) => stop());
  };
}
