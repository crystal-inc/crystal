import { nodeSceneTargets } from '@repo/engine/scene';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import { applyPreparedCanvasCandidate } from './applyCanvasCandidate';
import { createCandidateResourcePreparer } from './candidateResourcePreparer';
import { createCanvasGenerationGateway } from './canvasGenerationGateway';
import type { CanvasGenerationDependencies } from './canvasGenerationRun';
import { canvasGenerationPlacement } from './canvasGenerationPlacement';
import { createLocalSceneCanvasProjection } from './localSceneCanvasProjection';
import { resolveCanvasPage } from './resolveCanvasPage';

function currentCanvasCommitTarget() {
  const doc = getCurrentDoc();
  if (doc === null) return null;
  try {
    return Object.freeze({ doc, page: resolveCanvasPage(doc) });
  } catch {
    return null;
  }
}

function subscribeCanvasTarget(listener: () => void): () => void {
  const unsubscribeDoc = subscribeCurrentDoc(listener);
  const unsubscribeScene = subscribeCurrentLocalScene(listener);
  const unsubscribePage = useActivePageStore.subscribe((state, previous) => {
    if (state.activePageId !== previous.activePageId) listener();
  });
  return () => {
    unsubscribeDoc();
    unsubscribeScene();
    unsubscribePage();
  };
}

function buildCanvasGenerationDependencies(): CanvasGenerationDependencies {
  const resourcePreparer = createCandidateResourcePreparer(
    editorPreviewFontSource,
  );
  return {
    gateway: createCanvasGenerationGateway(),
    getCommitTarget: currentCanvasCommitTarget,
    getPlacement: () => canvasGenerationPlacement(requireGraph()),
    projection: createLocalSceneCanvasProjection({
      getTarget: () => {
        const target = currentCanvasCommitTarget();
        const localScene = getCurrentLocalScene();
        return target === null || localScene === null
          ? null
          : Object.freeze({
              doc: target.doc,
              localScene,
              sourcePage: target.page,
            });
      },
      subscribeTarget: subscribeCanvasTarget,
      resourcePreparer,
    }),
    applyCandidate: (input) => applyPreparedCanvasCandidate(input),
    select: (rootIds) =>
      useSelectionStore.getState().setSelection(nodeSceneTargets(rootIds)),
    focus: focusNodes,
  };
}

let shared: CanvasGenerationDependencies | null = null;

/** Stable product wiring captured once by the editor-lifetime executor. */
export function canvasGenerationDependencies(): CanvasGenerationDependencies {
  return (shared ??= buildCanvasGenerationDependencies());
}
