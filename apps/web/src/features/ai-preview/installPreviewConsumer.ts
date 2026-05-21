import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph, LocalScene } from '@repo/engine/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { DraftScene } from './DraftScene';
import { applyOpToDraft } from './interpreter/applyOpToDraft';

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  sceneGraph: SceneGraph;
  localScene: LocalScene;
  signal: AbortSignal;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  const draft = new DraftScene();

  // Bridge payloads → ghost ops in LocalScene
  const offKeyed = opts.presence.subscribeKeyed('ai/preview/*', (_userId, _key, payload) => {
    opts.localScene.setEnabled(true);   // restore visibility for new suggestion
    opts.localScene.clear();
    draft.clear();
    if (payload == null) return;
    const parsed = payload as PreviewPayload;
    if (!Array.isArray(parsed.ops)) return;
    for (const op of parsed.ops) {
      try {
        applyOpToDraft(op, draft, opts.localScene, opts.sceneGraph);
      } catch (e) {
        console.warn('[ai-preview] interpreter skipped op', op.kind, e);
      }
    }
  });

  // Real-node cleanup cascade
  const offStructure = opts.sceneGraph.subscribeStructure(({ removed }) => {
    for (const id of removed) opts.localScene.handleRealNodeRemoved(id);
  });

  // Copilot-style soft dismiss — when selection changes, hide the overlay.
  // State is preserved (ghosts/reparents/overrides intact); the renderer just
  // ignores LocalScene. A new preview payload re-enables before rewriting.
  let prevSelection = useSelectionStore.getState().selectedIds;
  const offSelection = useSelectionStore.subscribe((state) => {
    if (state.selectedIds === prevSelection) return;
    prevSelection = state.selectedIds;
    opts.localScene.setEnabled(false);
  });

  // Teardown
  opts.signal.addEventListener('abort', () => {
    offKeyed();
    offStructure();
    offSelection();
    opts.localScene.clear();
    draft.clear();
  }, { once: true });
}
