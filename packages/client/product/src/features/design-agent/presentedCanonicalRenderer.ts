import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';
import type {
  CanonicalRendererSnapshotV2,
  CanonicalRendererStoreV2,
} from './canonicalHandoff';

export type PresentedCanvasSourceV2 = Readonly<{
  document: WorkspaceDoc;
  pageId: string;
  graph: object;
  engine: CanvasEngineResetPort;
  head: WorkspaceHeadStore;
}>;
export interface PresentedCanvasSourcesV2 {
  read(): PresentedCanvasSourceV2 | null;
  subscribe(listener: () => void): () => void;
}
const liveSources: PresentedCanvasSourcesV2 = {
  read() {
    const document = getCurrentDoc(),
      engine = getCurrentCanvasEngine(),
      pageId = useActivePageStore.getState().activePageId,
      graph = useSceneStore.getState().graph;
    if (
      !document ||
      !engine ||
      !pageId ||
      !graph ||
      document.getPage(pageId)?.sceneGraph !== graph
    )
      return null;
    return {
      document,
      engine,
      pageId,
      graph,
      head: workspaceHeadRegistry.storeFor(document.id),
    };
  },
  subscribe(listener) {
    const off = [
      subscribeCurrentDoc(listener),
      subscribeCurrentCanvasEngine(listener),
      useActivePageStore.subscribe(listener),
      useSceneStore.subscribe(listener),
    ];
    return () => off.forEach((fn) => fn());
  },
};
const empty = (documentId = ''): CanonicalRendererSnapshotV2 =>
  Object.freeze({
    documentId,
    generation: null,
    serverSequence: null,
    stateHash: null,
    committedRevision: null,
  });

/** A head labels a frame only after the independent native canvas has presented it. */
export function createPresentedCanonicalRenderer(
  sources: PresentedCanvasSourcesV2 = liveSources,
): CanonicalRendererStoreV2 {
  let snapshot = empty(),
    controller: AbortController | null = null,
    detachSources: (() => void) | null = null;
  let detachBinding: (() => void) | null = null,
    retry: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: CanonicalRendererSnapshotV2) => {
    snapshot = next;
    for (const fn of [...listeners]) fn();
  };
  const cancel = () => {
    controller?.abort();
    controller = null;
    detachBinding?.();
    detachBinding = null;
    if (retry !== null) clearTimeout(retry);
    retry = null;
  };
  const refresh = () => {
    cancel();
    const source = sources.read();
    publish(empty(source?.document.id));
    if (!source || listeners.size === 0) return;
    const abort = new AbortController();
    controller = abort;
    const off = [
      source.document.subscribeRevision(refresh),
      source.head.subscribe(refresh),
      source.engine.subscribePresentationInvalidation?.(refresh),
    ];
    detachBinding = () => off.forEach((fn) => fn?.());
    queueMicrotask(() => {
      void capture(source, abort);
    });
  };
  const capture = async (
    source: PresentedCanvasSourceV2,
    abort: AbortController,
  ) => {
    if (abort.signal.aborted) return;
    const revision = source.document.getRevision(),
      head = source.head.getSnapshot();
    if (
      head.documentId !== source.document.id ||
      head.connectivity !== 'online' ||
      head.generation === null ||
      head.serverSequence === null ||
      head.stateHash === null ||
      !head.lastDesignAgentReceipt ||
      !source.engine.awaitPresentedScene
    )
      return;
    const current = () => {
      const live = sources.read();
      return (
        !abort.signal.aborted &&
        controller === abort &&
        live?.document === source.document &&
        live.engine === source.engine &&
        live.pageId === source.pageId &&
        live.graph === source.graph &&
        source.document.getRevision() === revision &&
        source.head.getSnapshot() === head
      );
    };
    try {
      const presented = await source.engine.awaitPresentedScene(abort.signal);
      if (!current()) return;
      if (!presented) {
        retry = setTimeout(refresh, 250);
        return;
      }
      publish(
        Object.freeze({
          documentId: source.document.id,
          logicalPageId: source.pageId,
          generation: head.generation,
          serverSequence: head.serverSequence,
          stateHash: head.stateHash,
          committedRevision: head.lastDesignAgentReceipt.committedRevision,
        }),
      );
    } catch {
      if (current()) retry = setTimeout(refresh, 250);
    }
  };
  return Object.freeze({
    requiresLogicalPageId: true,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        detachSources = sources.subscribe(refresh);
        refresh();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          cancel();
          detachSources?.();
          detachSources = null;
          snapshot = empty();
        }
      };
    },
  });
}
