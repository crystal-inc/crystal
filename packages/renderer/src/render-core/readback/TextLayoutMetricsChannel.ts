/**
 * The CANONICAL text-layout metrics channel (CRY-165) — the production
 * {@link TextLayoutMetricsProvider}, backed by render-core's own SkParagraph
 * layout, the one that also paints the glyphs.
 *
 * This is deliberately NOT a sibling of {@link ReadbackChannel}'s
 * `textExtents(nodeId)`. That reads the per-node layout cache render-core's
 * pre-pass fills, so it answers `{0, 0}` for a payload that has just arrived and
 * answers with the PREVIOUSLY PAINTED layout after an edit — one frame late,
 * which is the defect this channel exists to remove. Here the payload travels
 * IN with the request, nothing is looked up by node id, and no frame has to have
 * been rendered.
 *
 * ## Two seams, one decoder
 *
 * The wire is a fixed 48-byte little-endian record produced by render-core's
 * `render::text::metrics::encode_text_layout_metrics`. Both hosts produce it
 * from the SAME Rust entrypoint (`measure_text_layout_payload`), so the browser
 * and the native shell cannot answer differently — and both are decoded by the
 * one {@link decodeTextLayoutMetrics} below. The host difference is confined to
 * a {@link TextLayoutMetricsTransport}: bytes in, bytes out.
 *
 * ## Failure is never a guess
 *
 * An unknown wire version, a short buffer, a non-finite field, or a revision the
 * renderer did not echo back all throw {@link TextLayoutMetricsError}. None of
 * them fall back to an estimate: a wrong box that looks plausible is worse than
 * no box, because Scene Geometry can skip a commit but cannot un-commit a lie.
 *
 * ## `emptyDocumentStyle` needs no wire of its own
 *
 * A click-created node's first frame IS the empty-document case, so it has to be
 * sizeable — but the style it needs is already expressible in the document the
 * request carries. `emptyDocumentStyle` is therefore NOT a separate wire field,
 * and the record below has no slot for one.
 *
 * **The caller synthesizes the probe payload.** A completely empty ProseMirror
 * document flattens to a paragraph with ZERO runs, which carries no font tuple
 * and no size; render-core answers that with no line at all — correctly, since
 * inventing one would be the estimate this seam exists to remove. The caller
 * (Scene Geometry, Task 4) instead emits one **zero-length run** carrying the
 * caret's resolved style — `internFont(family, weight, italic)` for the font,
 * plus its size and line height — into the document it encodes. That is an
 * ordinary run record with an empty text slice; nothing about the wire changes.
 *
 * render-core measures such a payload as exactly the line box that same style
 * produces with text in it: `logicalSize` `0 × lineHeight`, a `firstLine` whose
 * block size and baseline match the text-bearing reference bit for bit, and
 * `inkBounds: null`. Pinned by render-core's
 * `an_empty_paragraph_measures_the_line_box_its_style_implies` and
 * `an_empty_paragraph_scales_with_its_font_size`.
 */
import {
  TextLayoutMetricsError,
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  type TextLayoutMetrics,
  type TextLayoutMetricsProvider,
  type TextLayoutMetricsRequest,
} from '../../text-metrics/types';

export { MAX_SYNC_TEXT_MEASUREMENT_BYTES } from '../../text-metrics/types';

/**
 * Wasm exports this channel reaches. Pinned against the Rust `#[no_mangle]`
 * signatures by render-core's `tests/wasm_exports_consistency.rs` — nothing in
 * the TypeScript toolchain catches a renamed export, so that guard is the only
 * thing standing between a rename and an `undefined` call in the browser.
 */
export interface RenderCoreTextMetricsExports {
  /**
   * Measure the TEXT delta section at `ptr`/`len` and return a pointer to the
   * encoded record, or 0 when the payload could not be decoded.
   */
  _text_layout_metrics(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  /** Byte length of the LAST `_text_layout_metrics` result. Read it AFTER. */
  _text_layout_metrics_len(): number;
  /** Glyph-complete positions for the supplied current TEXT payload. */
  _text_layout_payload_snapshot(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  /** Byte length of the LAST payload snapshot. Read it after the call. */
  _text_layout_payload_snapshot_len(): number;
  _malloc(n: number): number;
  _free(p: number): void;
  HEAPU8: Uint8Array;
}

/** Wire version of the metrics record — render-core's `TEXT_LAYOUT_METRICS_VERSION`. */
export const TEXT_LAYOUT_METRICS_VERSION = 1;

/** Encoded size of one metrics record — render-core's `TEXT_LAYOUT_METRICS_BYTES`. */
export const TEXT_LAYOUT_METRICS_BYTES = 48;

/** The highest `revision` the u32 wire field can carry without truncating. */
const MAX_REVISION = 0xffffffff;

/**
 * A measurement that did not happen. Defined with the SEAM
 * (`text-metrics/types.ts`) rather than here, because "the provider could not
 * answer" is part of what `measureText` may do rather than a property of this
 * one implementation — and Scene Geometry has to recognise it whichever
 * provider raised it. Re-exported so this channel's own surface is unchanged.
 */
export { TextLayoutMetricsError } from '../../text-metrics/types';

/**
 * Move one measurement across a host boundary: the encoded TEXT delta section
 * in, the encoded metrics record out, or `null` when the host could not measure
 * it. The browser transport is {@link createRenderCoreTextLayoutMetricsTransport};
 * a native shell supplies its own over the `RenderHost` channel, and both decode
 * through the same {@link decodeTextLayoutMetrics}.
 */
export type TextLayoutMetricsTransport = (
  document: Uint8Array,
  boxWidth: number,
  boxHeight: number,
  revision: number,
) => Uint8Array | null;

/** Payload-in/canonical-positions-out twin used for virtual occurrences. */
export type TextLayoutSnapshotTransport = TextLayoutMetricsTransport;

/**
 * Interns a resolved `(family, weight, italic)` tuple to the numeric font id
 * render-core registered that face under — in production
 * `DeltaSerializerV2.resolveFontId`, the very same numbering the font push
 * channel registers bytes with. Per {@link TextLayoutMetricsProvider}'s
 * contract the id space belongs to the provider, and for this provider the
 * provider is render-core, so nothing else may invent one.
 */
export type FontIdResolver = (
  family: string,
  weight: number,
  italic: boolean,
) => number;

function readFloat(view: DataView, offset: number, field: string): number {
  const value = view.getFloat32(offset, true);
  if (!Number.isFinite(value)) {
    throw new TextLayoutMetricsError(`${field} is not finite (${value})`);
  }
  return value;
}

/**
 * Decode one encoded metrics record. PURE and exported so it can be pinned to
 * the Rust encoder's byte layout by a hand-built buffer.
 *
 * Byte layout (all little-endian, matching `encode_text_layout_metrics`):
 *
 * ```text
 *  0  u32 version (= TEXT_LAYOUT_METRICS_VERSION)
 *  4  u32 revision
 *  8  f32 logical_width
 * 12  f32 logical_height
 * 16  u32 has_first_line
 * 20  f32 first_line_block_size
 * 24  f32 first_line_baseline_from_top
 * 28  u32 has_ink_bounds
 * 32  f32 ink_x
 * 36  f32 ink_y
 * 40  f32 ink_width
 * 44  f32 ink_height
 * ```
 *
 * A version this decoder does not know is REJECTED rather than read
 * optimistically: the fields after the header would be interpreted under the
 * wrong contract, and a plausible-looking wrong box is the one failure mode
 * this whole change exists to remove.
 *
 * `inkBounds` may sit outside the logical size — negative `x`/`y`, or an extent
 * past `logicalSize` — and that is legal, not a decode error. Legal glyph
 * overhang (a swash, an accent at a small line height, a synthesized oblique)
 * is exactly what paint invalidation needs to see.
 */
export function decodeTextLayoutMetrics(bytes: Uint8Array): TextLayoutMetrics {
  if (bytes.byteLength < TEXT_LAYOUT_METRICS_BYTES) {
    throw new TextLayoutMetricsError(
      `record is ${bytes.byteLength} bytes, expected at least ${TEXT_LAYOUT_METRICS_BYTES}`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const version = view.getUint32(0, true);
  if (version !== TEXT_LAYOUT_METRICS_VERSION) {
    throw new TextLayoutMetricsError(
      `unknown wire version ${version} (this decoder reads ${TEXT_LAYOUT_METRICS_VERSION})`,
    );
  }

  const revision = view.getUint32(4, true);
  const width = readFloat(view, 8, 'logicalWidth');
  const height = readFloat(view, 12, 'logicalHeight');

  const hasFirstLine = view.getUint32(16, true) !== 0;
  const firstLine = hasFirstLine
    ? {
        blockSize: readFloat(view, 20, 'firstLine.blockSize'),
        baselineFromTop: readFloat(view, 24, 'firstLine.baselineFromTop'),
      }
    : null;

  const hasInkBounds = view.getUint32(28, true) !== 0;
  const inkBounds = hasInkBounds
    ? {
        x: readFloat(view, 32, 'inkBounds.x'),
        y: readFloat(view, 36, 'inkBounds.y'),
        width: readFloat(view, 40, 'inkBounds.width'),
        height: readFloat(view, 44, 'inkBounds.height'),
      }
    : null;

  return {
    revision,
    logicalSize: { width, height },
    firstLine,
    inkBounds,
  };
}

/**
 * The browser transport: copy the document onto the wasm heap, measure, and
 * copy the record back off it.
 *
 * ORDER CONTRACT (mirrors `_text_layout_snapshot` / `_len`):
 * `_text_layout_metrics` writes the static result buffer and returns its
 * pointer; `_text_layout_metrics_len` reports the length of THAT write and must
 * be read AFTER it. The bytes are copied off `HEAPU8` immediately, because the
 * heap can be detached by memory growth on any later wasm call and the static
 * buffer is overwritten by the next measurement.
 */
export function createRenderCoreTextLayoutMetricsTransport(
  mod: RenderCoreTextMetricsExports,
): TextLayoutMetricsTransport {
  return (document, boxWidth, boxHeight, revision) => {
    if (document.byteLength === 0) return null;
    const ptr = mod._malloc(document.byteLength);
    if (ptr === 0) return null;
    try {
      mod.HEAPU8.set(document, ptr);
      const result = mod._text_layout_metrics(
        ptr,
        document.byteLength,
        boxWidth,
        boxHeight,
        revision,
      );
      const length = mod._text_layout_metrics_len();
      if (result === 0 || length === 0) return null;
      return mod.HEAPU8.slice(result, result + length);
    } finally {
      mod._free(ptr);
    }
  };
}

/**
 * Build the payload snapshot transport over the same heap and font-owning
 * render-core instance as metrics. The returned bytes use the existing v4
 * layout snapshot wire decoded by `decodeCanonicalLayoutSnapshot`.
 */
export function createRenderCoreTextLayoutSnapshotTransport(
  mod: RenderCoreTextMetricsExports,
): TextLayoutSnapshotTransport {
  return (document, boxWidth, boxHeight, revision) => {
    if (document.byteLength === 0) return null;
    const ptr = mod._malloc(document.byteLength);
    if (ptr === 0) return null;
    try {
      mod.HEAPU8.set(document, ptr);
      const result = mod._text_layout_payload_snapshot(
        ptr,
        document.byteLength,
        boxWidth,
        boxHeight,
        revision,
      );
      const length = mod._text_layout_payload_snapshot_len();
      if (result === 0 || length === 0) return null;
      return mod.HEAPU8.slice(result, result + length);
    } finally {
      mod._free(ptr);
    }
  };
}

/**
 * Build the canonical provider over a host transport and the font-id space
 * render-core registered its faces under.
 */
export function createTextLayoutMetricsChannel(
  transport: TextLayoutMetricsTransport,
  resolveFontId: FontIdResolver,
): TextLayoutMetricsProvider {
  return {
    internFont(family: string, weight: number, italic: boolean): number {
      return resolveFontId(family, weight, italic);
    },

    measureText(request: TextLayoutMetricsRequest): TextLayoutMetrics {
      const { revision } = request;
      if (request.document.byteLength > MAX_SYNC_TEXT_MEASUREMENT_BYTES) {
        throw new TextLayoutMetricsError(
          `${request.document.byteLength} document bytes exceeds the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte limit for node ${request.nodeId}`,
          'measurement-limit-exceeded',
        );
      }
      if (
        !Number.isInteger(revision) ||
        revision < 0 ||
        revision > MAX_REVISION
      ) {
        // The wire field is a u32. A revision that does not survive it would
        // come back as a DIFFERENT number and the same-frame check below would
        // reject a measurement that was actually correct — so refuse here,
        // where the cause is still visible.
        throw new TextLayoutMetricsError(
          `revision ${revision} is not a u32; it cannot survive the wire`,
        );
      }
      if (
        !Number.isFinite(request.boxWidth) ||
        !Number.isFinite(request.boxHeight)
      ) {
        throw new TextLayoutMetricsError(
          `box ${request.boxWidth}x${request.boxHeight} is not finite`,
        );
      }

      const encoded = transport(
        request.document,
        request.boxWidth,
        request.boxHeight,
        revision,
      );
      if (encoded === null) {
        throw new TextLayoutMetricsError(
          `the renderer could not measure node ${request.nodeId}`,
        );
      }

      const metrics = decodeTextLayoutMetrics(encoded);
      if (metrics.revision !== revision) {
        // The renderer ECHOES the request's revision, so a mismatch means the
        // record describes some other state. Refusing it is the whole point of
        // carrying a revision: it is what makes "same frame" checkable rather
        // than merely intended.
        throw new TextLayoutMetricsError(
          `stale metrics for node ${request.nodeId}: asked for revision ${revision}, got ${metrics.revision}`,
        );
      }
      return metrics;
    },
  };
}
