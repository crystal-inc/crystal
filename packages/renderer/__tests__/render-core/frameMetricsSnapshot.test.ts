import { describe, it, expect } from 'vitest';
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  FRAME_METRICS_BASE_BYTES,
  FRAME_METRICS_GHOST_BYTES,
  FRAME_METRICS_CONTENT_BYTES,
  FRAME_METRICS_PHANTOM_BYTES,
  FRAME_METRICS_PHANTOM_US_BYTES,
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
  type PaintBreakdown,
} from '../../src/render-core/FrameMetricsSnapshot';

/**
 * Build the exact little-endian buffer render-core's `read_frame_metrics` emits:
 * 15 leading u32, then 6 f64 (VRAM byte figures), then 11 u32 (per-pass timing µs),
 * then 3 trailing u32 (imageUploads / blankVisibleTiles / blitStretchMilli), then
 * the bake-together snapshot diagnostics — 1 f64 (vramSnapshotEst) + 3 u32 counts,
 * then 5 u32 ghost / stale-tile counters + 2 u32 content-staleness counters + 2 u32
 * phantom-pixel + 1 u32 phantomUs, then the 20 u32 paint-breakdown counters. Pins
 * the TS parser to the Rust encoder's byte layout — a field reorder / type change
 * on either side fails here.
 */
function buildBuffer(
  leadingU32: readonly number[],
  f64: readonly number[],
  timingU32: readonly number[],
  trailingU32: readonly number[],
  snapshotEst: number,
  tailU32: readonly number[],
  tail2U32: readonly number[],
  paintU32: readonly number[],
  textInstrU32: readonly number[],
  retainedU32: readonly number[],
): ArrayBuffer {
  expect(leadingU32.length).toBe(15);
  expect(f64.length).toBe(6);
  expect(timingU32.length).toBe(11);
  expect(trailingU32.length).toBe(3);
  expect(tailU32.length).toBe(3);
  // 5 ghost / stale-tile + 2 content-staleness + 2 phantom-pixel + 1 phantomUs.
  expect(tail2U32.length).toBe(10);
  // 11 per-kind + 9 per-op paint-breakdown counters.
  expect(paintU32.length).toBe(20);
  expect(textInstrU32.length).toBe(2);
  expect(retainedU32.length).toBe(1);
  const buf = new ArrayBuffer(FRAME_METRICS_BYTES);
  const view = new DataView(buf);
  let o = 0;
  for (const v of leadingU32) {
    view.setUint32(o, v, true);
    o += 4;
  }
  for (const v of f64) {
    view.setFloat64(o, v, true);
    o += 8;
  }
  for (const v of [...timingU32, ...trailingU32]) {
    view.setUint32(o, v, true);
    o += 4;
  }
  view.setFloat64(o, snapshotEst, true);
  o += 8;
  for (const v of [...tailU32, ...tail2U32, ...paintU32, ...textInstrU32, ...retainedU32]) {
    view.setUint32(o, v, true);
    o += 4;
  }
  expect(o).toBe(FRAME_METRICS_BYTES);
  return buf;
}

describe('parseFrameMetrics', () => {
  it('decodes a known buffer into every field in order', () => {
    // Distinct values per slot so a transposed pair would be caught.
    const buf = buildBuffer(
      [1, 12, 3, 40, 5, 5, 2, 7, 4, 11, 9000, 1, 6, 1234, 88],
      [134_217_728, 67_108_864, 1_048_576, 524_288, 262_144, 130_000],
      // 11 distinct timing µs so a transposed pair is caught.
      [21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 310],
      // imageUploads (8e.2) + blankVisibleTiles + blitStretchMilli — distinct trailing values.
      [13, 99, 1400],
      // vramSnapshotEst (bake-together diagnostic) — distinct f64 byte figure.
      988_888,
      // snapshotLeafCount / snapshotVariantCount / effectNodeCount — distinct counts.
      [7, 3, 9],
      // tilesBlitted / staleTilesBlitted / ghostsPruned / bakeScaleMilli / liveScaleMilli
      // / staleContentTiles / visibleCachedTiles / phantomPixels / phantomChecked / phantomUs.
      [101, 17, 3, 250, 1000, 5, 28, 40000, 1, 60000],
      // paint breakdown — 11 per-kind then 9 per-op, distinct so a transposed pair is caught.
      // rect..text, then solidFills..blurLayers.
      [401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414, 415, 416, 417, 418, 419, 420],
      // textNodesScanned / textNodesLaidOut — distinct so a transposed pair is caught.
      [501, 502],
      // retainedTiles.
      [503],
    );

    const snap = parseFrameMetrics(buf);
    const expected: FrameMetricsSnapshot = {
      frameType: 1,
      tilesPainted: 12,
      tilesPendingRemaining: 3,
      cacheHits: 40,
      cacheMisses: 5,
      tilesRerastered: 5,
      evictions: 2,
      saveLayers: 7,
      effectRebakes: 4,
      instanceRebakes: 11,
      paintWalkNodes: 9000,
      reindexActive: 1,
      imageDecodes: 6,
      deltaApplyUs: 1234,
      vramResourceCount: 88,
      vramResourceBytes: 134_217_728,
      vramPurgeableBytes: 67_108_864,
      vramTileEst: 1_048_576,
      vramInstanceEst: 524_288,
      vramImageEst: 262_144,
      vramTextAtlasResidual: 130_000,
      reindexUs: 21,
      decodeUs: 22,
      instanceSnapshotUs: 23,
      textLayoutUs: 24,
      effectBakeUs: 25,
      tilePaintUs: 26,
      blitVisibleUs: 27,
      blitBackdropUs: 28,
      blitChromeUs: 29,
      flushSubmitUs: 30,
      totalFrameUs: 310,
      imageUploads: 13,
      blankVisibleTiles: 99,
      blitStretchMilli: 1400,
      vramSnapshotEst: 988_888,
      snapshotLeafCount: 7,
      snapshotVariantCount: 3,
      effectNodeCount: 9,
      tilesBlitted: 101,
      staleTilesBlitted: 17,
      ghostsPruned: 3,
      bakeScaleMilli: 250,
      liveScaleMilli: 1000,
      staleContentTiles: 5,
      visibleCachedTiles: 28,
      phantomPixels: 40000,
      phantomChecked: 1,
      phantomUs: 60000,
      paint: {
        rect: 401,
        frame: 402,
        ellipse: 403,
        line: 404,
        arrow: 405,
        path: 406,
        slice: 407,
        section: 408,
        image: 409,
        instance: 410,
        text: 411,
        solidFills: 412,
        gradientFills: 413,
        strokes: 414,
        glyphRuns: 415,
        imageDraws: 416,
        clips: 417,
        dropShadows: 418,
        innerShadows: 419,
        blurLayers: 420,
      },
      textNodesScanned: 501,
      textNodesLaidOut: 502,
      retainedTiles: 503,
    };
    expect(snap).toEqual(expected);
  });

  it('reads VRAM byte figures beyond u32 range without truncation', () => {
    // 5 GiB resource bytes — would overflow a u32; f64 carries it exactly.
    const fiveGiB = 5 * 1024 * 1024 * 1024;
    const buf = buildBuffer(
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [fiveGiB, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0],
      0,
      [0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0],
      [0],
    );
    expect(parseFrameMetrics(buf).vramResourceBytes).toBe(fiveGiB);
  });

  it('decodes an all-zero buffer (pre-first-frame / uninitialized core)', () => {
    const buf = new ArrayBuffer(FRAME_METRICS_BYTES);
    const snap = parseFrameMetrics(buf);
    const { paint, ...scalars } = snap;
    expect(Object.values(scalars).every((v) => v === 0)).toBe(true);
    expect(paint).toEqual(PAINT_BREAKDOWN_ZERO);
    expect(Object.values(paint).every((v) => v === 0)).toBe(true);
  });

  it('throws on a buffer shorter than the base layout (real drift)', () => {
    expect(() => parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BASE_BYTES - 1))).toThrow(
      /too short/,
    );
  });

  it('tolerates a base-length buffer (older 164-byte wasm), defaulting diagnostics to 0', () => {
    const snap = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BASE_BYTES));
    expect(snap.vramSnapshotEst).toBe(0);
    expect(snap.snapshotLeafCount).toBe(0);
    expect(snap.snapshotVariantCount).toBe(0);
    expect(snap.effectNodeCount).toBe(0);
    // a field before the base boundary still reads (all-zero in this buffer):
    expect(snap.blitStretchMilli).toBe(0);
  });

  it('tolerates a ghost-length buffer (older 204-byte wasm), defaulting content diagnostics to 0', () => {
    // A buffer that carries the ghost counters but NOT the content-staleness pair.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_GHOST_BYTES));
    // Stamp a ghost field (liveScaleMilli @200) to prove the ghost block still reads.
    view.setUint32(200, 1500, true);
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.liveScaleMilli).toBe(1500);
    expect(snap.staleContentTiles).toBe(0);
    expect(snap.visibleCachedTiles).toBe(0);
  });

  it('tolerates a content-length buffer (older 212-byte wasm), defaulting phantom diagnostics to 0', () => {
    // Carries the content-staleness counters but NOT the phantom-pixel pair.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_CONTENT_BYTES));
    // Stamp a content field (visibleCachedTiles @208) to prove the content block reads.
    view.setUint32(208, 28, true);
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.visibleCachedTiles).toBe(28);
    expect(snap.phantomPixels).toBe(0);
    expect(snap.phantomChecked).toBe(0);
    expect(snap.phantomUs).toBe(0);
  });

  it('tolerates a phantom-length buffer (older 220-byte wasm), defaulting phantomUs + paint to 0', () => {
    // Carries the phantom-pixel counters but NOT phantomUs (the probe-timing pass).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_PHANTOM_BYTES));
    view.setUint32(216, 1, true); // phantomChecked — prove the phantom block reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.phantomChecked).toBe(1);
    expect(snap.phantomUs).toBe(0);
    expect(snap.paint).toEqual(PAINT_BREAKDOWN_ZERO);
  });

  it('tolerates a phantomUs-length buffer (older 224-byte wasm), defaulting paint to all-zero', () => {
    // Carries phantomUs but NOT the paint-breakdown block (offsets ≥ 224).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_PHANTOM_US_BYTES));
    view.setUint32(220, 777, true); // phantomUs — prove the phantomUs slot still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.phantomUs).toBe(777);
    expect(snap.paint).toEqual(PAINT_BREAKDOWN_ZERO);
  });

  it('parses the paint-breakdown block when present (full 304-byte wasm)', () => {
    // A full-length buffer with ONLY the paint block stamped — proves the 20 u32
    // at offset 224 decode in order (rect first, blurLayers last).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_BYTES));
    view.setUint32(224, 5, true); // paint.rect — first paint counter
    view.setUint32(264, 9, true); // paint.text — 11th (last per-kind) @ 224 + 10*4
    view.setUint32(268, 12, true); // paint.solidFills — first per-op
    view.setUint32(300, 3, true); // paint.blurLayers — last counter @ 224 + 19*4
    const snap = parseFrameMetrics(view.buffer);
    const expected: PaintBreakdown = {
      ...PAINT_BREAKDOWN_ZERO,
      rect: 5,
      text: 9,
      solidFills: 12,
      blurLayers: 3,
    };
    expect(snap.paint).toEqual(expected);
  });
});
