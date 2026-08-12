import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph, LocalScene } from '@repo/engine/scene';
import { applyOpToLocalScene } from '@repo/workspace/operations';
import type { ComponentRegistry } from '@repo/workspace';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  sceneGraph: SceneGraph;
  localScene: LocalScene;
  pageId: string;
  components: ComponentRegistry;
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

export function installPreviewConsumer(
  opts: InstallPreviewConsumerOptions,
): void {
  const owner = Symbol('ai-preview');
  let projection = opts.localScene.forOwner(owner);
  // Bridge payloads → ghost ops in LocalScene. Validate BEFORE touching
  // LocalScene — a malformed write, an in-progress status push, or a stray
  // tombstone must not nuke a live preview the user hasn't acted on yet.
  const offKeyed = opts.presence.subscribeKeyed(
    opts.keyPattern,
    (_userId, _key, payload) => {
      if (payload == null) return;
      const parsed = payload as PreviewPayload;
      if (!Array.isArray(parsed.ops)) return;

      projection.clear();
      projection = opts.localScene.forOwner(owner);
      for (const op of parsed.ops) {
        try {
          applyOpToLocalScene(op, projection, opts.sceneGraph, {
            pageId: opts.pageId,
            components: opts.components,
          });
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
      opts.onPreviewActiveChange?.(!projection.isEmpty());
    },
  );

  // Real-node cleanup cascade
  const offStructure = opts.sceneGraph.subscribeStructure(({ removed }) => {
    for (const id of removed) opts.localScene.handleRealNodeRemoved(id);
  });

  // A selection change dismisses only this producer's projection.
  let prevSelection = useSelectionStore.getState().selection;
  const offSelection = useSelectionStore.subscribe((state) => {
    if (state.selection === prevSelection) return;
    prevSelection = state.selection;
    projection.clear();
    projection = opts.localScene.forOwner(owner);
    opts.onPreviewActiveChange?.(false);
  });

  // Teardown
  opts.signal.addEventListener(
    'abort',
    () => {
      offKeyed();
      offStructure();
      offSelection();
      projection.clear();
      opts.onPreviewActiveChange?.(false);
    },
    { once: true },
  );
}
