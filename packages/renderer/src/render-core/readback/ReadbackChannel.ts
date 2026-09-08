/**
 * The renderer → TS read-back channel contract (spec §14.2).
 *
 * Some derived geometry — text layout snapshots, text extents, label
 * measurement — is computed inside the Rust render core but needed back on the
 * TS side (editor caret/selection overlays, auto-resize box-fit, container-label
 * collision avoidance, …). This interface is that boundary.
 *
 * The read-backs are decoded from render-core's wasm exports (C.1 + C.2 in
 * `wasm_api::readback`):
 *   - `text_layout_snapshot(id)` + `text_layout_snapshot_len(id)` → a binary
 *     per-line + per-run snapshot decoded by {@link decodeLayoutSnapshot}.
 *   - `text_extents(id)` → 2×f32 `[content_width, total_height]`.
 *   - `measure_label(ptr, len, font_size)` → an f32 advance width.
 *
 * {@link createRenderCoreReadbackChannel} is the production implementation used
 * by editor consumers such as caret/selection mapping through
 * `getLayoutSnapshot`. The channel and decoder keep the boundary typed and
 * independently testable.
 */
import type { RGBA } from '@repo/paint';
import type {
  Direction,
  LayoutLine,
  LayoutResult,
  LayoutRun,
  WritingMode,
} from '../../shapes/text/types';

/**
 * Resolves a string node id to the interned numeric id render-core's wasm
 * exports take. The delta serializer (`DeltaSerializerV2.internedId`) owns this
 * intern table, so the flip binds this to `serializer.internedId.bind(...)`.
 * Returns `undefined` when the id was never interned or has been retired — the
 * channel degrades gracefully (snapshot → `null`, extents → `{ 0, 0 }`).
 */
export type NodeIdResolver = (nodeId: string) => number | undefined;

export interface ReadbackChannel {
  /**
   * Synchronous laid-out geometry of a text node, decoded from render-core's
   * cached layout. Returns `null` when the node isn't a laid-out text node
   * (cache miss / unknown id). Synchronous because the editor reads it inline
   * while mapping a caret/selection — at the flip this reads a pushed cache; the
   * direct wasm read here is structured so a cache slots in transparently.
   *
   * GLYPH-COMPLETE `LayoutResult` (9b.8): one snapshot record per cached
   * visual line (including soft wraps), with painted geometry (blockStart, baseline, blockSize,
   * inlineSize, pmStart/pmEnd) and per-run PM spans + painted extents PLUS the
   * glyph-level fields the caret/selection mappers index between glyphs —
   * `glyphAdvances` (run-local cumulative trailing edge per source code unit),
   * `graphemeToSourceCodeUnit`, and `sourceText`. See
   * {@link decodeLayoutSnapshot}.
   */
  getLayoutSnapshot(
    nodeId: string,
    expectedRevision: number,
  ): LayoutResult | null;

  /** Measured rendered extents of a text node, by node id. */
  textExtents(nodeId: string): Promise<{ width: number; height: number }>;

  /** Measured rendered width of a label string at a given font size. */
  measureLabel(text: string, fontSizePx: number): Promise<number>;

  /**
   * EYEDROPPER PIXEL READ-BACK (9b.7). The RGBA of a single DEVICE pixel at
   * top-left screen-space `(x, y)` on the painted GL/Skia surface — the ONLY
   * renderer→TS pixel channel besides the text snapshots. The eyedropper reads
   * color from this channel. Synchronous: a pointer-up reads it inline. `x` / `y` are DEVICE
   * pixels (the caller multiplies CSS coords by `canvas.width / rect.width`,
   * matching what render-core painted). Returns `null` when the read is
   * out-of-bounds / fails / no module is attached.
   */
  samplePixel(x: number, y: number): RGBA | null;
}

/** Wasm exports the read-back channel reaches (leading-underscore C ABI fns). */
export interface RenderCoreReadbackExports {
  _text_layout_snapshot(id: number): number;
  _text_layout_snapshot_len(id: number): number;
  _text_extents(id: number): number;
  _measure_label(ptr: number, len: number, fontSize: number): number;
  /** Read a `w×h` device-pixel rect at top-left `(x,y)`; returns a heap pointer. */
  _sample_pixels(x: number, y: number, w: number, h: number): number;
  /** Byte length of the last `_sample_pixels` buffer (call AFTER it). */
  _sample_pixels_len(): number;
  _malloc(n: number): number;
  _free(p: number): void;
  HEAPU8: Uint8Array;
}

/**
 * Decode the first pixel of a `sample_pixels` buffer into a normalized
 * {@link RGBA} (0–1 channels). The wire is tightly-packed UNPREMULTIPLIED
 * RGBA8888, row-major, top-left first — so the leading 4 bytes are the pixel at
 * the read's origin. PURE + exported so it can be unit-tested against a
 * hand-built buffer that pins this decoder to the Rust encoder's byte layout. A
 * buffer shorter than 4 bytes (out-of-bounds / failed read) decodes to `null`.
 */
export function decodeSampledPixel(bytes: Uint8Array): RGBA | null {
  if (bytes.length < 4) return null;
  return {
    r: bytes[0]! / 255,
    g: bytes[1]! / 255,
    b: bytes[2]! / 255,
    a: bytes[3]! / 255,
  };
}

const WRITING_MODE: WritingMode = 'horizontal-tb';
const DIRECTION: Direction = 'ltr';

/**
 * Wire version of the layout snapshot — must match render-core's
 * `LAYOUT_SNAPSHOT_VERSION`. The decoder reads this byte first and returns an
 * empty result on a mismatch, so a stale Rust/TS pairing fails closed (no caret)
 * rather than mis-parsing the byte stream.
 */
export const LAYOUT_SNAPSHOT_VERSION = 4;

export interface CanonicalLayoutSnapshot {
  readonly revision: number;
  readonly layout: LayoutResult;
}

/**
 * Decode the glyph-complete binary layout snapshot (produced by render-core's
 * `serialize_layout_snapshot`, 9b.8) into a `LayoutResult`. PURE + exported so
 * it can be unit-tested against a hand-built buffer that pins this decoder to the
 * Rust encoder's byte layout.
 *
 * Byte layout (all little-endian, matching `serialize_layout_snapshot`):
 *   u8  version             (= LAYOUT_SNAPSHOT_VERSION)
 *   u64 revision             (render-core CachedText.version)
 *   u32 line_count
 *   per line:
 *     f32 block_start
 *     f32 baseline            (block_start + first-line baseline)
 *     f32 height              (line-box block size)
 *     f32 x_origin            (inline origin of the line)
 *     u32 pm_start
 *     u32 pm_end
 *     u32 run_count
 *     per run:
 *       u32 run_pm_start
 *       u32 run_pm_end
 *       f32 x_offset          (run inline offset within the line)
 *       f32 width             (run painted inline width)
 *       u32 source_text_len   (UTF-8 byte length of authored source_text)
 *       u8[source_text_len]   source_text bytes (pre-textCase run slice)
 *       u32 painted_text_len  (UTF-8 byte length of painted text)
 *       u8[painted_text_len]  exact textCase-applied run slice
 *       u32 step_count        (= source code-unit count of the run)
 *       per step:
 *         u32 source_code_unit  (run-local source offset: 0,1,2,…)
 *         f32 advance           (cumulative trailing-edge x, run-local)
 *
 * `inlineSize` (result) = max line `x_origin + inlineSize`; `blockSize` = max
 * line `blockStart + blockSize`. An empty / too-short / wrong-version buffer
 * decodes to a result with zero lines.
 */
export function decodeLayoutSnapshot(buf: ArrayBuffer): LayoutResult {
  return decodeCanonicalLayoutSnapshot(buf)?.layout ?? emptyLayoutResult();
}

/** Decode the revision-bearing canonical snapshot; malformed/v2 input is rejected. */
export function decodeCanonicalLayoutSnapshot(
  buf: ArrayBuffer,
): CanonicalLayoutSnapshot | null {
  try {
    return decodeCanonicalLayoutSnapshotUnchecked(buf);
  } catch {
    return null;
  }
}

function decodeCanonicalLayoutSnapshotUnchecked(
  buf: ArrayBuffer,
): CanonicalLayoutSnapshot | null {
  const view = new DataView(buf);
  const lines: LayoutLine[] = [];

  // Header: version byte (1) + u64 revision (8) + line_count (4).
  if (buf.byteLength < 13) return null;
  if (view.getUint8(0) !== LAYOUT_SNAPSHOT_VERSION) return null;

  let offset = 1;
  const revisionBig = view.getBigUint64(offset, true);
  if (revisionBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const revision = Number(revisionBig);
  offset += 8;
  const lineCount = view.getUint32(offset, true);
  offset += 4;

  const decoder = new TextDecoder();
  let inlineSize = 0;
  let blockSize = 0;

  for (let i = 0; i < lineCount; i++) {
    const blockStart = view.getFloat32(offset, true);
    offset += 4;
    const baseline = view.getFloat32(offset, true);
    offset += 4;
    const lineBlockSize = view.getFloat32(offset, true);
    offset += 4;
    const xOrigin = view.getFloat32(offset, true);
    offset += 4;
    const pmStart = view.getUint32(offset, true);
    offset += 4;
    const pmEnd = view.getUint32(offset, true);
    offset += 4;
    const runCount = view.getUint32(offset, true);
    offset += 4;

    const runs: LayoutRun[] = [];
    let lineInlineSize = 0;
    for (let r = 0; r < runCount; r++) {
      const runPmStart = view.getUint32(offset, true);
      offset += 4;
      const runPmEnd = view.getUint32(offset, true);
      offset += 4;
      const xOffset = view.getFloat32(offset, true);
      offset += 4;
      const width = view.getFloat32(offset, true);
      offset += 4;

      const sourceTextLen = view.getUint32(offset, true);
      offset += 4;
      const sourceText = decoder.decode(
        new Uint8Array(buf, offset, sourceTextLen),
      );
      offset += sourceTextLen;

      const paintedTextLen = view.getUint32(offset, true);
      offset += 4;
      const paintedText = decoder.decode(
        new Uint8Array(buf, offset, paintedTextLen),
      );
      offset += paintedTextLen;

      const stepCount = view.getUint32(offset, true);
      offset += 4;
      const glyphAdvances: number[] = [];
      const graphemeToSourceCodeUnit: number[] = [];
      for (let s = 0; s < stepCount; s++) {
        graphemeToSourceCodeUnit.push(view.getUint32(offset, true));
        offset += 4;
        glyphAdvances.push(view.getFloat32(offset, true));
        offset += 4;
      }
      // Trailing source offset (one past the last code unit) so the run's word
      // scan + grapheme math have the closing boundary, mirroring the in-thread
      // layout's `graphemeToSourceCodeUnit` of length stepCount + 1.
      graphemeToSourceCodeUnit.push(sourceText.length);

      lineInlineSize = Math.max(lineInlineSize, xOffset + width);
      runs.push(
        makeRun({
          pmStart: runPmStart,
          pmEnd: runPmEnd,
          inlineOffset: xOffset,
          width,
          blockSize: lineBlockSize,
          sourceText,
          paintedText,
          glyphAdvances,
          graphemeToSourceCodeUnit,
        }),
      );
    }

    lines.push(
      makeLine({
        runs,
        baseline,
        blockStart,
        blockSize: lineBlockSize,
        xOrigin,
        pmStart,
        pmEnd,
        inlineSize: lineInlineSize,
      }),
    );

    inlineSize = Math.max(inlineSize, xOrigin + lineInlineSize);
    blockSize = Math.max(blockSize, blockStart + lineBlockSize);
  }

  return {
    revision,
    layout: {
      lines,
      truncated: false,
      writingMode: WRITING_MODE,
      inlineSize,
      blockSize,
    },
  };
}

function emptyLayoutResult(): LayoutResult {
  return {
    lines: [],
    truncated: false,
    writingMode: WRITING_MODE,
    inlineSize: 0,
    blockSize: 0,
  };
}

interface MakeRunFields {
  pmStart: number;
  pmEnd: number;
  inlineOffset: number;
  width: number;
  blockSize: number;
  sourceText: string;
  paintedText: string;
  /** Run-local cumulative trailing-edge x, one per source code unit. */
  glyphAdvances: readonly number[];
  /** Run-local source code-unit offset per step (+ a trailing boundary). */
  graphemeToSourceCodeUnit: readonly number[];
}

/**
 * Build a `LayoutRun` from the snapshot's per-run fields (9b.8 glyph-complete).
 * `glyphAdvances` + `graphemeToSourceCodeUnit` + `sourceText` come straight off
 * the wire so `mapPMPosToLayout` / `screenPosToPMPos` / `expandSelectionToWord`
 * read them like an in-thread `LayoutResult`. Style fields (font, color,
 * decoration) the snapshot doesn't carry stay defaulted — the caret/selection
 * mappers don't read them. `graphemeToCodeUnit` (PAINTED-side, used only by the
 * in-thread truncate pass) stays empty: the read-back path never re-truncates.
 */
function makeRun(fields: MakeRunFields): LayoutRun {
  return {
    text: fields.paintedText,
    fontSize: 0,
    fontFamily: '',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    pmStart: fields.pmStart,
    pmEnd: fields.pmEnd,
    inlineOffset: fields.inlineOffset,
    inlineSize: fields.width,
    blockSize: fields.blockSize,
    glyphAdvances: fields.glyphAdvances,
    graphemeToCodeUnit: [],
    sourceText: fields.sourceText,
    graphemeToSourceCodeUnit: fields.graphemeToSourceCodeUnit,
    direction: DIRECTION,
  };
}

/** Build a `LayoutLine`, defaulting the fields the snapshot doesn't carry. */
function makeLine(fields: {
  runs: LayoutRun[];
  baseline: number;
  blockStart: number;
  blockSize: number;
  xOrigin: number;
  pmStart: number;
  pmEnd: number;
  inlineSize: number;
}): LayoutLine {
  return {
    runs: fields.runs,
    baseline: fields.baseline,
    paragraphIndex: 0,
    isFirstLineOfParagraph: true,
    isLastLineOfParagraph: true,
    listPrefix: null,
    // x_origin folds alignment + list/paragraph indent into one inline origin;
    // the snapshot carries the resolved value, not the components.
    paragraphIndent: fields.xOrigin,
    listIndent: 0,
    textAlign: 'left',
    justifySlack: 0,
    spacingAbove: 0,
    isTruncated: false,
    pmStart: fields.pmStart,
    pmEnd: fields.pmEnd,
    blockStart: fields.blockStart,
    inlineSize: fields.inlineSize,
    blockSize: fields.blockSize,
    direction: DIRECTION,
  };
}

/**
 * The real {@link ReadbackChannel} over a render-core wasm module. `idResolver`
 * maps string node ids to the interned numeric ids the wasm exports take (the
 * delta serializer's `internedId`).
 *
 * `snapshotCache` is an optional pre-pushed `nodeId → LayoutResult` map: at the
 * flip the editor reads layout snapshots inline (synchronously), so the channel
 * prefers a pushed cache when present and falls back to a live wasm read
 * otherwise. For C.3 the direct wasm read is the only path callers exercise.
 */
export function createRenderCoreReadbackChannel(
  mod: RenderCoreReadbackExports,
  idResolver: NodeIdResolver,
  snapshotCache?: ReadonlyMap<string, CanonicalLayoutSnapshot>,
): ReadbackChannel {
  return {
    getLayoutSnapshot(
      nodeId: string,
      expectedRevision: number,
    ): LayoutResult | null {
      const cached = snapshotCache?.get(nodeId);
      if (cached) {
        return cached.revision === expectedRevision ? cached.layout : null;
      }

      const id = idResolver(nodeId);
      if (id === undefined) return null;

      // ORDER CONTRACT (render-core `wasm_api::readback`): `_text_layout_snapshot(id)`
      // SERIALIZES into the static buffer and returns its pointer;
      // `_text_layout_snapshot_len` returns the length of THAT last serialize —
      // it must be read AFTER the snapshot call. Reading it first returned the
      // PREVIOUS snapshot's length: whenever the layout length changed between
      // polls (every keystroke while editing), the slice below carried the
      // wrong byte count and `decodeLayoutSnapshot` ran off the buffer
      // (`RangeError: Offset is outside the bounds of the DataView` — the
      // caret/selection overlay warning storm).
      const ptr = mod._text_layout_snapshot(id);
      const len = mod._text_layout_snapshot_len(id);
      if (len === 0 || ptr === 0) return null;

      // Copy the bytes off the heap before decoding — HEAPU8.buffer can be
      // detached/grown by a later wasm call, and the static return buffer is
      // overwritten by the next snapshot call.
      const bytes = mod.HEAPU8.slice(ptr, ptr + len);
      const snapshot = decodeCanonicalLayoutSnapshot(bytes.buffer);
      return snapshot?.revision === expectedRevision ? snapshot.layout : null;
    },

    textExtents(nodeId: string): Promise<{ width: number; height: number }> {
      const id = idResolver(nodeId);
      if (id === undefined) return Promise.resolve({ width: 0, height: 0 });

      const ptr = mod._text_extents(id);
      // Copy the 8 bytes off the heap before reading: `HEAPU8.buffer` DETACHES
      // if wasm memory grows, so a view onto it is only valid until the next
      // wasm call. Reading from the copy is order-independent (matches the
      // snapshot/sample readers above).
      const view = new DataView(mod.HEAPU8.slice(ptr, ptr + 8).buffer);
      const width = view.getFloat32(0, true);
      const height = view.getFloat32(4, true);
      return Promise.resolve({ width, height });
    },

    measureLabel(text: string, fontSizePx: number): Promise<number> {
      const bytes = new TextEncoder().encode(text);
      if (bytes.length === 0) return Promise.resolve(0);

      const ptr = mod._malloc(bytes.length);
      mod.HEAPU8.set(bytes, ptr);
      const width = mod._measure_label(ptr, bytes.length, fontSizePx);
      mod._free(ptr);
      return Promise.resolve(width);
    },

    samplePixel(x: number, y: number): RGBA | null {
      const ptr = mod._sample_pixels(Math.round(x), Math.round(y), 1, 1);
      const len = mod._sample_pixels_len();
      if (ptr === 0 || len < 4) return null;
      // Copy the bytes off the heap before decoding — HEAPU8.buffer can be
      // detached/grown by a later wasm call, and the static return buffer is
      // overwritten by the next `sample_pixels` call.
      const bytes = mod.HEAPU8.slice(ptr, ptr + len);
      return decodeSampledPixel(bytes);
    },
  };
}

/**
 * Stub {@link ReadbackChannel} for callers that don't have a render-core module
 * yet. `getLayoutSnapshot` returns `null` (a caret reader degrades gracefully);
 * the async methods reject so a real consumer can't silently get bogus zero
 * extents from the stub.
 */
const NOT_IMPLEMENTED = 'render-core readback: no module attached';

export function createStubReadbackChannel(): ReadbackChannel {
  return {
    getLayoutSnapshot(): LayoutResult | null {
      return null;
    },
    textExtents(): Promise<{ width: number; height: number }> {
      return Promise.reject(new Error(NOT_IMPLEMENTED));
    },
    measureLabel(): Promise<number> {
      return Promise.reject(new Error(NOT_IMPLEMENTED));
    },
    samplePixel(): RGBA | null {
      // No module attached → no painted surface to sample (the eyedropper
      // degrades to "no color", matching `getLayoutSnapshot`'s graceful null).
      return null;
    },
  };
}
