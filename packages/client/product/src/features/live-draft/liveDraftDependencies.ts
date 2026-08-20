import { nodeSceneTargets } from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import { applyDraftCandidate } from './applyDraftCandidate';
import type { DraftProjectionV1 } from './draftProjection';
import { createDraftGateway } from './draftGateway';
import { createLocalSceneDraftProjection } from './localSceneDraftProjection';
import type { LiveDraftDependenciesV1 } from './liveDraftRun';
import { resolveDraftPage } from './resolveDraftPage';
import { slotColumnPlacement } from './slotPlacement';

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
type WiredLiveDraftDependenciesV1 = LiveDraftDependenciesV1 &
  Readonly<{ projection: DraftProjectionV1 }>;

function buildLiveDraftDependencies(): WiredLiveDraftDependenciesV1 {
  return {
    gateway: createDraftGateway(),
    getLocalScene: getCurrentLocalScene,
    getDoc: getCurrentDoc,
    getSlotPlacement: () => slotColumnPlacement(requireGraph()),
    projection: createLocalSceneDraftProjection({
      getTarget: () => {
        const doc = getCurrentDoc();
        const localScene = getCurrentLocalScene();
        return doc === null || localScene === null
          ? null
          : Object.freeze({
              localScene,
              sourcePage: resolveDraftPage(doc),
            });
      },
      fonts: editorPreviewFontSource,
    }),
    applyCandidate: ({ doc, candidate, placement }) =>
      applyDraftCandidate({
        doc,
        page: resolveDraftPage(doc),
        candidate,
        placement,
        // The editor's own residency path, which is where the real Inter bytes are. The candidate
        // bundle's font bytes are an authority handle rather than a face, so the applier swaps in
        // the resident one for each tuple — see `resolveBundleFonts`.
        fonts: editorPreviewFontSource,
      }),
    select: (rootIds) =>
      useSelectionStore.getState().setSelection(nodeSceneTargets(rootIds)),
    // Committed roots, so the id-resolving focus is the right one here. The run's separate
    // `focusBounds` covers the projected slots, whose ids the committed graph has never seen.
    focus: focusNodes,
    focusBounds,
  };
}

let shared: WiredLiveDraftDependenciesV1 | null = null;

/**
 * Memoised because `createDraftGateway()` builds an oRPC client and this is called from a render.
 * Everything else in the bag is a stable module reference, so one shared instance is also the
 * honest shape: two callers would be two views of one product wiring.
 */
export function liveDraftDependencies(): WiredLiveDraftDependenciesV1 {
  return (shared ??= buildLiveDraftDependencies());
}
