import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph, LocalScene } from '@repo/engine/scene';
import { applyOpToLocalScene } from '@repo/workspace/operations';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  sceneGraph: SceneGraph;
  localScene: LocalScene;
  signal: AbortSignal;
  /** Presence key pattern this consumer subscribes to. The caller owns the
   *  pattern because it depends on which bridge / producer writes the
   *  payloads — the consumer's logic itself is producer-agnostic. */
  keyPattern: string;
  /** Optional callback fired with `true` when a non-null payload is applied
   *  to LocalScene, `false` when the overlay is dismissed or torn down. Used
   *  by the host UI (e.g. AutocompleteExperiment key-hint chip) to mirror
   *  preview activity. */
  onPreviewActiveChange?(active: boolean): void;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  // Bridge payloads → ghost ops in LocalScene. Validate BEFORE touching
  // LocalScene — a malformed write, an in-progress status push, or a stray
  // tombstone must not nuke a live preview the user hasn't acted on yet.
  const offKeyed = opts.presence.subscribeKeyed(opts.keyPattern, (_userId, _key, payload) => {
    if (payload == null) return;
    const parsed = payload as PreviewPayload;
    if (!Array.isArray(parsed.ops)) return;

    opts.localScene.setEnabled(true);   // restore visibility for new suggestion
    opts.localScene.clear();
    for (const op of parsed.ops) {
      try {
        applyOpToLocalScene(op, opts.localScene, opts.sceneGraph);
      } catch (e) {
        console.warn('[preview] interpreter skipped op', op.kind, e);
      }
    }
    opts.onPreviewActiveChange?.(true);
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
    opts.onPreviewActiveChange?.(false);
  });

  // Teardown
  opts.signal.addEventListener('abort', () => {
    offKeyed();
    offStructure();
    offSelection();
    opts.localScene.clear();
    opts.onPreviewActiveChange?.(false);
  }, { once: true });
}
