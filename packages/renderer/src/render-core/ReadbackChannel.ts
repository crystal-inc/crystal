/**
 * The renderer → TS read-back channel contract (spec §14.2).
 *
 * Some derived geometry — text layout snapshots, text extents, label
 * measurement — is computed inside the Rust render core but needed back on the
 * TS side (editor caret/selection overlays, auto-resize box-fit, container-label
 * collision avoidance, …). This interface is that boundary.
 *
 * The read-backs are decoded from render-core's wasm exports (C.1 + C.2 in
 * `wasm_api.rs`):
 *   - `text_layout_snapshot(id)` + `text_layout_snapshot_len(id)` → a binary
 *     per-line + per-run snapshot decoded by {@link decodeLayoutSnapshot}.
 *   - `text_extents(id)` → 2×f32 `[content_width, total_height]`.
 *   - `measure_label(ptr, len, font_size)` → an f32 advance width.
 *
 * {@link createRenderCoreReadbackChannel} is the real implementation; the editor
 * consumer that drives it (caret/selection mapping off `getLayoutSnapshot`) is
 * wired at the renderer-v2 flip — this channel + its decoder land now so the
 * boundary is typed and unit-tested ahead of that.
 */
import type {
  Direction,
  LayoutLine,
  LayoutResult,
  LayoutRun,
  WritingMode,
} from '../shapes/text/types';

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
   * PARTIAL `LayoutResult`: the C.1 snapshot is minimal — one snapshot line per
   * cached paragraph, with per-line geometry (blockStart, baseline, blockSize,
   * inlineSize, pmStart/pmEnd) and per-run PM spans + painted extents. The
   * glyph-level fields (`glyphAdvances`, `sourceText`, grapheme maps) are NOT
   * carried yet and decode to empty defaults — see {@link decodeLayoutSnapshot}.
   */
  getLayoutSnapshot(nodeId: string): LayoutResult | null;

  /** Measured rendered extents of a text node, by node id. */
  textExtents(nodeId: string): Promise<{ width: number; height: number }>;

  /** Measured rendered width of a label string at a given font size. */
  measureLabel(text: string, fontSizePx: number): Promise<number>;
}

/** Wasm exports the read-back channel reaches (leading-underscore C ABI fns). */
export interface RenderCoreReadbackExports {
  _text_layout_snapshot(id: number): number;
  _text_layout_snapshot_len(id: number): number;
  _text_extents(id: number): number;
  _measure_label(ptr: number, len: number, fontSize: number): number;
  _malloc(n: number): number;
  _free(p: number): void;
  HEAPU8: Uint8Array;
}

const WRITING_MODE: WritingMode = 'horizontal-tb';
const DIRECTION: Direction = 'ltr';

/**
 * Decode C.1's binary layout snapshot (produced by render-core's
 * `serialize_layout_snapshot`) into a `LayoutResult`. PURE + exported so it can
 * be unit-tested against a hand-built buffer that pins this decoder to the Rust
 * encoder's byte layout.
 *
 * Byte layout (all little-endian, matching `serialize_layout_snapshot`):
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
 *
 * `inlineSize` (result) = max line `x_origin + inlineSize`; `blockSize` = max
 * line `blockStart + blockSize`. An empty buffer (no cache) decodes to a result
 * with zero lines.
 */
export function decodeLayoutSnapshot(buf: ArrayBuffer): LayoutResult {
  const view = new DataView(buf);
  const lines: LayoutLine[] = [];

  if (buf.byteLength < 4) {
    return { lines, truncated: false, writingMode: WRITING_MODE, inlineSize: 0, blockSize: 0 };
  }

  let offset = 0;
  const lineCount = view.getUint32(offset, true);
  offset += 4;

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

      lineInlineSize = Math.max(lineInlineSize, xOffset + width);
      runs.push(makeRun(runPmStart, runPmEnd, width, lineBlockSize));
    }

    lines.push(makeLine({
      runs,
      baseline,
      blockStart,
      blockSize: lineBlockSize,
      xOrigin,
      pmStart,
      pmEnd,
      inlineSize: lineInlineSize,
    }));

    inlineSize = Math.max(inlineSize, xOrigin + lineInlineSize);
    blockSize = Math.max(blockSize, blockStart + lineBlockSize);
  }

  return { lines, truncated: false, writingMode: WRITING_MODE, inlineSize, blockSize };
}

/**
 * Build a `LayoutRun` from the snapshot's per-run fields. The glyph-level fields
 * the snapshot doesn't carry are defaulted.
 *
 * partial: enriched when C.4 needs glyph detail (glyphAdvances, sourceText,
 * grapheme maps come from a richer snapshot/read-back at the flip).
 */
function makeRun(pmStart: number, pmEnd: number, width: number, blockSize: number): LayoutRun {
  return {
    text: '',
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
    pmStart,
    pmEnd,
    inlineSize: width,
    blockSize,
    // partial: enriched when C.4 needs glyph detail.
    glyphAdvances: [],
    graphemeToCodeUnit: [],
    sourceText: '',
    graphemeToSourceCodeUnit: [],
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
  snapshotCache?: ReadonlyMap<string, LayoutResult>,
): ReadbackChannel {
  return {
    getLayoutSnapshot(nodeId: string): LayoutResult | null {
      const cached = snapshotCache?.get(nodeId);
      if (cached) return cached;

      const id = idResolver(nodeId);
      if (id === undefined) return null;

      const len = mod._text_layout_snapshot_len(id);
      const ptr = mod._text_layout_snapshot(id);
      if (len === 0 || ptr === 0) return null;

      // Copy the bytes off the heap before decoding — HEAPU8.buffer can be
      // detached/grown by a later wasm call, and the static return buffer is
      // overwritten by the next snapshot call.
      const bytes = mod.HEAPU8.slice(ptr, ptr + len);
      return decodeLayoutSnapshot(bytes.buffer);
    },

    textExtents(nodeId: string): Promise<{ width: number; height: number }> {
      const id = idResolver(nodeId);
      if (id === undefined) return Promise.resolve({ width: 0, height: 0 });

      const ptr = mod._text_extents(id);
      // Read 2×f32 LE off a fresh view on the live buffer (valid across memory
      // growth — mirrors the spike's caret-rect reader).
      const view = new DataView(mod.HEAPU8.buffer, ptr, 8);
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
  };
}
