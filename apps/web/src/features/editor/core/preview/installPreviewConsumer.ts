import type { PreviewPayload } from '@repo/ai/bridge';
import { ALT_LAYOUTS_PREVIEW_KIND, type AltLayoutsPreviewMetadata } from '@repo/ai/experiments/alt-layouts';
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
  /** Routed the `alt-layouts` experiment's metadata payload. These previews are
   *  rendered by the carousel (which clones the real subtree), NOT via the
   *  generic LocalScene op interpreter — so they bypass the clear-and-apply path
   *  entirely and are handed to the host here. */
  onAltLayouts?(meta: AltLayoutsPreviewMetadata): void;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  // Bridge payloads → ghost ops in LocalScene. Validate BEFORE touching
  // LocalScene — a malformed write, an in-progress status push, or a stray
  // tombstone must not nuke a live preview the user hasn't acted on yet.
  const offKeyed = opts.presence.subscribeKeyed(opts.keyPattern, (_userId, _key, payload) => {
    if (payload == null) return;
    const parsed = payload as PreviewPayload;

    // alt-layouts is rendered by the carousel (clones the real subtree for
    // faithful colors/text), NOT via the generic op interpreter. Route its
    // metadata to the host and return WITHOUT clearing LocalScene — clearing
    // would wipe the carousel's staged ghosts.
    const meta = parsed.metadata as { kind?: string } | undefined;
    if (meta?.kind === ALT_LAYOUTS_PREVIEW_KIND) {
      opts.onAltLayouts?.(parsed.metadata as AltLayoutsPreviewMetadata);
      return;
    }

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
    // Only signal "active" when at least one op actually produced overlay
    // content. Empty payloads, or payloads whose every op silently no-ops
    // (e.g. addVariant against a set that doesn't exist, partial-emit
    // insertNode whose parent has since been deleted), leave LocalScene
    // empty — surfacing the key-hint chip in that case would lie about a
    // ghost the user can't see. Match the soft-dismiss path by emitting
    // `false` so any previously-stuck "true" state clears.
    opts.onPreviewActiveChange?.(!opts.localScene.isEmpty());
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
