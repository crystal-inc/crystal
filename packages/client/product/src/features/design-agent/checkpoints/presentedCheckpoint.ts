import type { LocalSceneView } from '@repo/engine/scene';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export type CheckpointPresentationIdentityV1 = Readonly<{
  runId: string;
  checkpointHash: string;
  documentId: string;
  logicalPageId: string;
  overlayGeneration: number;
}>;
export interface CheckpointPresentationPortV1 {
  awaitPresented(
    expected: CheckpointPresentationIdentityV1,
    signal: AbortSignal,
  ): Promise<CheckpointPresentationIdentityV1 | null>;
  subscribeInvalidation(listener: () => void): () => void;
}
type Source = Readonly<{
  documentId: string;
  logicalPageId: string;
  graph: object;
  localScene: LocalSceneView;
  engine: CanvasEngineResetPort;
  subscribeInvalidation(listener: () => void): () => void;
}>;
export interface CheckpointPresentationSources {
  read(): Source | null;
  subscribe(listener: () => void): () => void;
}
const currentSources: CheckpointPresentationSources = {
  read() {
    const document = getCurrentDoc(),
      localScene = getCurrentLocalScene(),
      engine = getCurrentCanvasEngine();
    const logicalPageId = useActivePageStore.getState().activePageId,
      graph = useSceneStore.getState().graph;
    if (
      !document ||
      !localScene ||
      !engine ||
      !logicalPageId ||
      !graph ||
      document.getPage(logicalPageId)?.sceneGraph !== graph ||
      !localScene.isBasedOn(graph)
    )
      return null;
    return {
      documentId: document.id,
      logicalPageId,
      graph,
      localScene,
      engine,
      subscribeInvalidation(listener) {
        const off = [
          localScene.subscribe(listener),
          graph.subscribeAll(listener),
          engine.subscribePresentationInvalidation?.(listener),
        ];
        return () => off.forEach((fn) => fn?.());
      },
    };
  },
  subscribe(listener) {
    const off = [
      subscribeCurrentDoc(listener),
      subscribeCurrentLocalScene(listener),
      subscribeCurrentCanvasEngine(listener),
      useActivePageStore.subscribe(listener),
      useSceneStore.subscribe(listener),
    ];
    return () => off.forEach((fn) => fn());
  },
};

/** A native receipt labels only the unchanged document, page and effective scene. */
export function createCheckpointPresentationPort(
  sources: CheckpointPresentationSources = currentSources,
): CheckpointPresentationPortV1 {
  return {
    async awaitPresented(expected, signal) {
      signal.throwIfAborted();
      const source = sources.read();
      if (
        !source?.engine.awaitPresentedScene ||
        source.documentId !== expected.documentId ||
        source.logicalPageId !== expected.logicalPageId
      )
        return null;
      let invalidated = false;
      const invalidate = () => {
        invalidated = true;
      };
      const off = [
        sources.subscribe(invalidate),
        source.subscribeInvalidation(invalidate),
      ];
      const cleanup = () => {
        off.splice(0).forEach((fn) => fn());
        signal.removeEventListener('abort', cleanup);
      };
      signal.addEventListener('abort', cleanup, { once: true });
      try {
        const presented = await source.engine.awaitPresentedScene(signal);
        const live = sources.read();
        return presented &&
          !signal.aborted &&
          !invalidated &&
          live?.documentId === source.documentId &&
          live.logicalPageId === source.logicalPageId &&
          live.graph === source.graph &&
          live.localScene === source.localScene &&
          live.engine === source.engine
          ? Object.freeze({ ...expected })
          : null;
      } finally {
        cleanup();
      }
    },
    subscribeInvalidation(listener) {
      let offBinding: (() => void) | undefined;
      const bind = () => {
        offBinding?.();
        offBinding = sources.read()?.subscribeInvalidation(listener);
      };
      bind();
      const off = sources.subscribe(() => {
        bind();
        listener();
      });
      return () => {
        off();
        offBinding?.();
      };
    },
  };
}
