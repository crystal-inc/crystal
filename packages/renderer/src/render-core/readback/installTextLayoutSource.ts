// packages/renderer/src/render-core/readback/installTextLayoutSource.ts
//
// Registers the SYNCHRONOUS text-layout READ-BACK source (Task 9d.2) against a
// serializer's interned-id space, extracted from `RenderCoreCanvasEngine`. Same
// lifecycle as the push channels — the engine calls this on init + every page
// switch (fresh serializer → fresh ids) and clears the module-level source in
// `destroy`.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { setActiveTextLayoutSource, type TextLayoutSource } from './activeTextLayoutSource';
import { recordTextLayoutSourceBinding } from './textLayoutSeamBinding';
import { decodeLayoutSnapshot } from './ReadbackChannel';

/**
 * Register the read-back text-layout source against `serializer`'s interned-id
 * space, so the editor's caret and selection geometry read render-core's
 * glyph-complete layout snapshot (`layoutSnapshot`) instead of an in-thread
 * `layoutTextDoc`. It returns `null` on a cache miss (the node hasn't been laid
 * out by render-core's render pre-pass yet — the first-edit-frame race), at
 * which point a SURFACE consumer draws from the in-thread path that frame, so
 * the caret is never missing.
 *
 * This is the POSITIONS seam and nothing else. Auto-resize box fitting used to
 * read it and no longer does: how big a text node is comes from the SIZING seam
 * (`installTextLayoutMetricsProvider`), measured against the current payload in
 * the frame the change lands. See `activeTextLayoutSource.ts` for the split and
 * `textLayoutSeamBinding.ts` for the invariant that keeps the two seams one
 * authority.
 *
 * No-op only when there is no core yet (the source stays cleared → surface
 * consumers run their in-thread path). `layoutSnapshot` is a REQUIRED host
 * method (main's `RenderCoreHost` refactor — no longer an optional `readback`
 * export), so a live core always installs the source. The registration is a
 * module-level singleton; the engine's `destroy` clears it.
 */
export function installTextLayoutSource(
  core: RenderCoreHost | null,
  serializer: DeltaSerializerV2,
): void {
  if (!core) {
    setActiveTextLayoutSource(null);
    recordTextLayoutSourceBinding(null);
    return;
  }
  // Host-owned read-back: the seam interns the string node id and asks the
  // host for snapshot bytes — the transport (WASM in-process, or Tauri IPC
  // answering from a warmed cache) is the host's concern. The byte →
  // `LayoutResult` PARSING stays engine-side (`decodeLayoutSnapshot`). Intrinsic
  // sizing is owned by SceneGeometryProjection and does not depend on renderer
  // read-back.
  const source: TextLayoutSource = {
    getLayoutSnapshot: (nodeId) => {
      const interned = serializer.internedId(nodeId);
      if (interned === undefined) return null;
      const bytes = core.layoutSnapshot(interned);
      if (!bytes || bytes.length === 0) return null;
      // Decode from a tight, non-shared `ArrayBuffer`: `.slice()` copies into a
      // fresh `Uint8Array<ArrayBuffer>` so `.buffer` is exactly the snapshot
      // bytes (host-agnostic — any byteOffset / over-large backing buffer is
      // normalized). A caret read, not a per-frame path, so the copy is cheap.
      return decodeLayoutSnapshot(bytes.slice().buffer);
    },
  };
  setActiveTextLayoutSource(source);
  recordTextLayoutSourceBinding({ core, serializer });
}
