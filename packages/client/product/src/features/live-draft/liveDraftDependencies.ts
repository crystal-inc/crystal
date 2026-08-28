import { nodeSceneTargets } from '@repo/engine/scene';
import { devTrace } from '@repo/shared';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import { applyPreparedDraftCandidate } from './applyDraftCandidate';
import { createCandidateResourcePreparer } from './candidateResourcePreparer';
import { createDraftGateway } from './draftGateway';
import { createLocalSceneDraftProjection } from './localSceneDraftProjection';
import type { LiveDraftDependenciesV1 } from './liveDraftRun';
import { resolveDraftPage } from './resolveDraftPage';
import { slotColumnPlacement } from './slotPlacement';

function currentDraftCommitTarget() {
  const doc = getCurrentDoc();
  if (doc === null) return null;
  try {
    return Object.freeze({ doc, page: resolveDraftPage(doc) });
  } catch {
    return null;
  }
}

function subscribeDraftTarget(listener: () => void): () => void {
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

/**
 * What the live-draft run is wired to in the product.
 *
 * Every member is an accessor or an action, which is the run's stated precondition: the bag is read
 * ONCE when the run is created, so anything that appears after mount — the engine's overlay, the
 * open document, the active page's graph — has to be reachable through a reader captured before it
 * existed. Module- and store-level readers satisfy that; a closure over render state would not.
 *
 * This file holds no rule of its own. `resolveDraftPage`, `applyDraftCandidate`, `slotColumnPlacement`
 * and `focusBounds` each own their decision and are tested without a renderer; what happens here is
 * that they are handed to each other.
 */
function buildLiveDraftDependencies(): LiveDraftDependenciesV1 {
  const resourcePreparer = createCandidateResourcePreparer(
    editorPreviewFontSource,
  );
  return {
    gateway: createDraftGateway(),
    getLocalScene: getCurrentLocalScene,
    getCommitTarget: currentDraftCommitTarget,
    getSlotPlacement: () => slotColumnPlacement(requireGraph()),
    projection: createLocalSceneDraftProjection({
      getTarget: () => {
        const target = currentDraftCommitTarget();
        const localScene = getCurrentLocalScene();
        return target === null || localScene === null
          ? null
          : Object.freeze({
              doc: target.doc,
              localScene,
              sourcePage: target.page,
            });
      },
      subscribeTarget: subscribeDraftTarget,
      resourcePreparer,
    }),
    applyCandidate: ({ doc, page, preparedCandidate, expectedRevision }) =>
      applyPreparedDraftCandidate({
        doc,
        page,
        preparedCandidate,
        expectedRevision,
      }),
    select: (rootIds) =>
      useSelectionStore.getState().setSelection(nodeSceneTargets(rootIds)),
    // Committed roots, so the id-resolving focus is the right one here. The run's separate
    // `focusBounds` covers the projected slots, whose ids the committed graph has never seen.
    focus: focusNodes,
    focusBounds,
    now: () => performance.now(),
    observeMetrics: (snapshot) =>
      devTrace('live-draft.metrics', () => ({ ...snapshot })),
  };
}

let shared: LiveDraftDependenciesV1 | null = null;

/**
 * Memoised because `createDraftGateway()` builds an oRPC client and this is called from a render.
 * Everything else in the bag is a stable module reference, so one shared instance is also the
 * honest shape: two callers would be two views of one product wiring.
 */
export function liveDraftDependencies(): LiveDraftDependenciesV1 {
  return (shared ??= buildLiveDraftDependencies());
}
