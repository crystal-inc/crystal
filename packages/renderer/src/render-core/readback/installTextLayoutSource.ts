// packages/renderer/src/render-core/readback/installTextLayoutSource.ts
//
// Registers the SYNCHRONOUS text-layout READ-BACK source (Task 9d.2) against a
// serializer's interned-id space, extracted from `RenderCoreCanvasEngine`. Same
// lifecycle as the push channels — the engine calls this on init + every page
// switch (fresh serializer → fresh ids) and clears the module-level source in
// `destroy`.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { hasComponent } from '@repo/engine/nodes';
import { createTextLayoutMetricsRequest } from '../../text-metrics/createTextLayoutMetricsRequest';
import {
  setActiveTextLayoutSource,
  type TextLayoutSource,
} from './activeTextLayoutSource';
import { recordTextLayoutSourceBinding } from './textLayoutSeamBinding';
import { decodeCanonicalLayoutSnapshot } from './ReadbackChannel';

/**
 * Register the read-back text-layout source against `serializer`'s interned-id
 * space, so the editor's caret and selection geometry read render-core's
 * glyph-complete layout snapshot (`layoutSnapshot`). It returns `null` on a
 * cache miss or revision mismatch; consumers defer custom geometry until the
 * exact current payload has been laid out.
 *
 * This is the POSITIONS seam and nothing else. Auto-resize box fitting used to
 * read it and no longer does: how big a text node is comes from the SIZING seam
 * (`installTextLayoutMetricsProvider`), measured against the current payload in
 * the frame the change lands. See `activeTextLayoutSource.ts` for the split and
 * `textLayoutSeamBinding.ts` for the invariant that keeps the two seams one
 * authority.
 *
 * No-op only when there is no core yet (the source stays cleared and surface
 * consumers defer custom positions). `layoutSnapshot` is a REQUIRED host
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
  const occurrenceTransport = core.textLayoutSnapshot;
  let occurrenceRevision = 0;
  const source: TextLayoutSource = {
    getLayoutSnapshot: (nodeId) => {
      const expectedRevision = serializer.expectedTextLayoutRevision(nodeId);
      if (expectedRevision === null) return null;
      const interned = serializer.internedId(nodeId);
      if (interned === undefined) return null;
      const bytes = core.layoutSnapshot(interned);
      if (!bytes || bytes.length === 0) return null;
      // Decode from a tight, non-shared `ArrayBuffer`: `.slice()` copies into a
      // fresh `Uint8Array<ArrayBuffer>` so `.buffer` is exactly the snapshot
      // bytes (host-agnostic — any byteOffset / over-large backing buffer is
      // normalized). A caret read, not a per-frame path, so the copy is cheap.
      const snapshot = decodeCanonicalLayoutSnapshot(bytes.slice().buffer);
      return snapshot?.revision === expectedRevision ? snapshot.layout : null;
    },
    ...(occurrenceTransport
      ? {
          getLayoutSnapshotForOccurrence: (occurrence) => {
            if (!hasComponent(occurrence.node, 'text')) return null;
            occurrenceRevision = (occurrenceRevision + 1) >>> 0;
            try {
              const transform = occurrence.node.components.transform;
              const request = createTextLayoutMetricsRequest({
                nodeId: occurrence.key,
                revision: occurrenceRevision,
                text: occurrence.node.components.text,
                boxWidth: transform.width,
                boxHeight: transform.height,
                internFont: (family, weight, italic) =>
                  serializer.resolveFontId(family, weight, italic),
              });
              const bytes = occurrenceTransport(
                request.document,
                request.boxWidth,
                request.boxHeight,
                request.revision,
              );
              if (!bytes || bytes.length === 0) return null;
              const snapshot = decodeCanonicalLayoutSnapshot(
                bytes.slice().buffer,
              );
              if (snapshot?.revision !== request.revision) return null;
              return { ...occurrence, layout: snapshot.layout };
            } catch {
              // Missing font, admission rejection or transport failure means
              // this occurrence has no canonical answer. Never fabricate one.
              return null;
            }
          },
        }
      : {}),
  };
  setActiveTextLayoutSource(source);
  recordTextLayoutSourceBinding({ core, serializer });
}
