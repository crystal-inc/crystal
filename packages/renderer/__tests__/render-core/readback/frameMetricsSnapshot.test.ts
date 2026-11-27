import { describe, it, expect } from 'vitest';
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  FRAME_METRICS_BASE_BYTES,
  FRAME_METRICS_GHOST_BYTES,
  FRAME_METRICS_CONTENT_BYTES,
  FRAME_METRICS_PHANTOM_BYTES,
  FRAME_METRICS_PHANTOM_US_BYTES,
  FRAME_METRICS_PRE_RESIDUAL_BYTES,
  FRAME_METRICS_RESIDUAL_BYTES,
  FRAME_METRICS_PROGRAM_BYTES,
  FRAME_METRICS_PROGRAM_DENSITY_BYTES,
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
  type PaintBreakdown,
} from '../../../src/render-core/readback/FrameMetricsSnapshot';

/**
 * Build the exact little-endian buffer render-core's `read_frame_metrics` emits:
 * 15 leading u32, then 6 f64 (VRAM byte figures), then 9 u32 (per-pass timing µs),
 * then 3 trailing u32 (imageUploads / blankVisibleTiles / blitStretchMilli), then
 * the snapshot diagnostics — 2 u32 counts (variant / effect-node), then 5 u32
 * ghost / stale-tile counters + 2 u32 content-staleness counters + 2 u32
 * phantom-pixel + 1 u32 phantomUs, then the 20 u32 paint-breakdown counters,
 * 2 u32 text pre-pass counters, 1 u32 retainedTiles, the f64 vramRetainedEst
 * (unparsed), the 6 u32 frame-timing residual-closure fields and finally the 3
 * u32 program counters. Pins the
 * TS parser to the Rust encoder's byte layout — a field reorder / type change on
 * either side fails here.
 */
function buildBuffer(
  leadingU32: readonly number[],
  f64: readonly number[],
  timingU32: readonly number[],
  trailingU32: readonly number[],
  tailU32: readonly number[],
  tail2U32: readonly number[],
  paintU32: readonly number[],
  textInstrU32: readonly number[],
  retainedU32: readonly number[],
  residualU32: readonly number[],
  programU32: readonly number[],
): ArrayBuffer {
  expect(leadingU32.length).toBe(15);
  expect(f64.length).toBe(6);
  expect(timingU32.length).toBe(9);
  expect(trailingU32.length).toBe(3);
  expect(tailU32.length).toBe(2);
  // 5 ghost / stale-tile + 2 content-staleness + 2 phantom-pixel + 1 phantomUs.
  expect(tail2U32.length).toBe(10);
  // 11 per-kind + 9 per-op paint-breakdown counters.
  expect(paintU32.length).toBe(20);
  expect(textInstrU32.length).toBe(2);
  expect(retainedU32.length).toBe(1);
  // overrideTextUs / assetUpgradeUs / evictionUs / housekeepingUs / stalenessUs /
  // unattributedFrameUs.
  expect(residualU32.length).toBe(6);
  // programLiveVisible / programCompiles / programEffectBakes /
  // programEffectDensityReductions / programPointerLiveVisible.
  expect(programU32.length).toBe(5);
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
  for (const v of [
    ...timingU32,
    ...trailingU32,
    ...tailU32,
    ...tail2U32,
    ...paintU32,
    ...textInstrU32,
    ...retainedU32,
  ]) {
    view.setUint32(o, v, true);
    o += 4;
  }
  o += 8; // f64 vramRetainedEst — left zero in this worked fixture
  for (const v of [...residualU32, ...programU32]) {
    view.setUint32(o, v, true);
    o += 4;
  }
  expect(o).toBe(FRAME_METRICS_BYTES);
  return buf;
}

describe('parseFrameMetrics', () => {
  it('exposes the retained snapshot estimate without treating missing bytes as zero', () => {
    const current = new ArrayBuffer(FRAME_METRICS_BYTES);
    new DataView(current).setFloat64(296, 42 * 1024 * 1024, true);
    expect(parseFrameMetrics(current)).toHaveProperty(
      'vramRetainedEst',
      42 * 1024 * 1024,
    );
    expect(parseFrameMetrics(new ArrayBuffer(296))).toHaveProperty(
      'vramRetainedEst',
      null,
    );
  });

  it('decodes a known buffer into every field in order', () => {
    // Distinct values per slot so a transposed pair would be caught.
    const buf = buildBuffer(
      [1, 12, 3, 40, 5, 5, 2, 7, 4, 11, 9000, 1, 6, 1234, 88],
      [134_217_728, 67_108_864, 1_048_576, 524_288, 262_144, 130_000],
      // 9 distinct timing µs so a transposed pair is caught.
      [21, 22, 23, 24, 26, 27, 29, 30, 310],
      // imageUploads (8e.2) + blankVisibleTiles + blitStretchMilli — distinct trailing values.
      [13, 99, 1400],
      // snapshotVariantCount / effectNodeCount — distinct counts.
      [3, 9],
      // tilesBlitted / staleTilesBlitted / ghostsPruned / bakeScaleMilli / liveScaleMilli
      // / staleContentTiles / visibleCachedTiles / phantomPixels / phantomChecked / phantomUs.
      [101, 17, 3, 250, 1000, 5, 28, 40000, 1, 60000],
      // paint breakdown — 11 per-kind then 9 per-op, distinct so a transposed pair is caught.
      // rect..text, then solidFills..blurLayers.
      [
        401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414,
        415, 416, 417, 418, 419, 420,
      ],
      // textNodesScanned / textNodesLaidOut — distinct so a transposed pair is caught.
      [501, 502],
      // retainedTiles.
      [503],
      // overrideTextUs / assetUpgradeUs / evictionUs / housekeepingUs / stalenessUs
      // / unattributedFrameUs — distinct so a transposed pair is caught.
      [601, 602, 603, 604, 605, 606],
      // programLiveVisible / programCompiles / programEffectBakes /
      // programEffectDensityReductions / programPointerLiveVisible.
      [701, 702, 703, 704, 705],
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
      overrideTextUs: 601,
      tilePaintUs: 26,
      blitVisibleUs: 27,
      blitChromeUs: 29,
      flushSubmitUs: 30,
      assetUpgradeUs: 602,
      housekeepingUs: 604,
      evictionUs: 603,
      stalenessUs: 605,
      totalFrameUs: 310,
      unattributedFrameUs: 606,
      programLiveVisible: 701,
      programCompiles: 702,
      programEffectBakes: 703,
      programEffectDensityReductions: 704,
      programPointerLiveVisible: 705,
      imageUploads: 13,
      blankVisibleTiles: 99,
      blitStretchMilli: 1400,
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
      vramRetainedEst: 0,
    };
    expect(snap).toEqual(expected);
  });

  it('reads VRAM byte figures beyond u32 range without truncation', () => {
    // 5 GiB resource bytes — would overflow a u32; f64 carries it exactly.
    const fiveGiB = 5 * 1024 * 1024 * 1024;
    const buf = buildBuffer(
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [fiveGiB, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0],
      [0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0],
      [0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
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
    expect(() =>
      parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BASE_BYTES - 1)),
    ).toThrow(/too short/);
  });

  it('tolerates a base-length buffer (short read), defaulting diagnostics to 0', () => {
    const snap = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BASE_BYTES));
    expect(snap.snapshotVariantCount).toBe(0);
    expect(snap.effectNodeCount).toBe(0);
    // a field before the base boundary still reads (all-zero in this buffer):
    expect(snap.blitStretchMilli).toBe(0);
  });

  it('tolerates a ghost-length buffer (short read), defaulting content diagnostics to 0', () => {
    // A buffer that carries the ghost counters but NOT the content-staleness pair.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_GHOST_BYTES));
    // Stamp a ghost field (liveScaleMilli @184) to prove the ghost block still reads.
    view.setUint32(180, 1500, true);
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.liveScaleMilli).toBe(1500);
    expect(snap.staleContentTiles).toBe(0);
    expect(snap.visibleCachedTiles).toBe(0);
  });

  it('tolerates a content-length buffer (short read), defaulting phantom diagnostics to 0', () => {
    // Carries the content-staleness counters but NOT the phantom-pixel pair.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_CONTENT_BYTES));
    // Stamp a content field (visibleCachedTiles @192) to prove the content block reads.
    view.setUint32(188, 28, true);
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.visibleCachedTiles).toBe(28);
    expect(snap.phantomPixels).toBe(0);
    expect(snap.phantomChecked).toBe(0);
    expect(snap.phantomUs).toBe(0);
  });

  it('tolerates a phantom-length buffer (short read), defaulting phantomUs + paint to 0', () => {
    // Carries the phantom-pixel counters but NOT phantomUs (the probe-timing pass).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_PHANTOM_BYTES));
    view.setUint32(196, 1, true); // phantomChecked — prove the phantom block reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.phantomChecked).toBe(1);
    expect(snap.phantomUs).toBe(0);
    expect(snap.paint).toEqual(PAINT_BREAKDOWN_ZERO);
  });

  it('tolerates a phantomUs-length buffer (short read), defaulting paint to all-zero', () => {
    // Carries phantomUs but NOT the paint-breakdown block (offsets ≥ 204).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_PHANTOM_US_BYTES));
    view.setUint32(200, 777, true); // phantomUs — prove the phantomUs slot still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.phantomUs).toBe(777);
    expect(snap.paint).toEqual(PAINT_BREAKDOWN_ZERO);
  });

  it('parses the paint-breakdown block when present (full-length wasm)', () => {
    // A full-length buffer with ONLY the paint block stamped — proves the 20 u32
    // at offset 204 decode in order (rect first, blurLayers last).
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_BYTES));
    view.setUint32(204, 5, true); // paint.rect — first paint counter
    view.setUint32(244, 9, true); // paint.text — 11th (last per-kind) @ 204 + 10*4
    view.setUint32(248, 12, true); // paint.solidFills — first per-op
    view.setUint32(280, 3, true); // paint.blurLayers — last counter @ 204 + 19*4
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

  it('parses the frame-timing residual-closure block at its own offsets', () => {
    // A full-length buffer with ONLY the residual block stamped — proves the six
    // u32 after the retained-VRAM f64 decode at the offsets the Rust packer writes.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_BYTES));
    view.setUint32(304, 11, true); // overrideTextUs
    view.setUint32(308, 22, true); // assetUpgradeUs
    view.setUint32(312, 33, true); // evictionUs
    view.setUint32(316, 44, true); // housekeepingUs
    view.setUint32(320, 55, true); // stalenessUs
    view.setUint32(324, 66, true); // unattributedFrameUs
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.overrideTextUs).toBe(11);
    expect(snap.assetUpgradeUs).toBe(22);
    expect(snap.evictionUs).toBe(33);
    expect(snap.housekeepingUs).toBe(44);
    expect(snap.stalenessUs).toBe(55);
    expect(snap.unattributedFrameUs).toBe(66);
    // The block sits AFTER every pre-existing field, so nothing that came before it
    // moved — spot-check the two ends of the older layout.
    expect(snap.frameType).toBe(0);
    expect(snap.retainedTiles).toBe(0);
  });

  it('tolerates a pre-program buffer (older wasm), defaulting the program counters to 0', () => {
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_RESIDUAL_BYTES));
    view.setUint32(324, 66, true); // unattributedFrameUs — the older tail still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.unattributedFrameUs).toBe(66);
    expect(snap.programLiveVisible).toBe(0);
    expect(snap.programCompiles).toBe(0);
    expect(snap.programEffectBakes).toBe(0);
    expect(snap.programEffectDensityReductions).toBe(0);
    expect(snap.programPointerLiveVisible).toBe(0);
  });

  it('tolerates a buffer without the pointer counter (older wasm), defaulting it to 0', () => {
    const view = new DataView(
      new ArrayBuffer(FRAME_METRICS_PROGRAM_DENSITY_BYTES),
    );
    view.setUint32(340, 7, true); // programEffectDensityReductions still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.programEffectDensityReductions).toBe(7);
    expect(snap.programPointerLiveVisible).toBe(0);
  });

  it('tolerates a buffer without the density counter (older wasm), defaulting it to 0', () => {
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_PROGRAM_BYTES));
    view.setUint32(336, 9, true); // programEffectBakes — the older tail still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.programEffectBakes).toBe(9);
    expect(snap.programEffectDensityReductions).toBe(0);
  });

  it('tolerates a pre-residual buffer (older wasm), defaulting the new timers to 0', () => {
    // A buffer that carries everything through the retained-VRAM f64 but NOT the
    // residual-closure block — the layout as it shipped before that block existed.
    const view = new DataView(
      new ArrayBuffer(FRAME_METRICS_PRE_RESIDUAL_BYTES),
    );
    view.setUint32(292, 4, true); // retainedTiles — prove the older tail still reads
    const snap = parseFrameMetrics(view.buffer);
    expect(snap.retainedTiles).toBe(4);
    expect(snap.overrideTextUs).toBe(0);
    expect(snap.assetUpgradeUs).toBe(0);
    expect(snap.evictionUs).toBe(0);
    expect(snap.housekeepingUs).toBe(0);
    expect(snap.stalenessUs).toBe(0);
    expect(snap.unattributedFrameUs).toBe(0);
  });

  it('carries a residual the profiler can reconstruct from the passes it decoded', () => {
    // The residual is computed in Rust, but it must be CONSISTENT with the pass
    // fields on the wire: an overlay that re-derives `total − Σ(passes)` from the
    // decoded snapshot has to land on the same number, or the two disagree in front
    // of the user. This buffer carries a self-consistent frame; the check is the
    // arithmetic contract between the decoded fields, not a re-implementation.
    const view = new DataView(new ArrayBuffer(FRAME_METRICS_BYTES));
    view.setUint32(124, 6_000, true); // tilePaintUs
    view.setUint32(128, 1_000, true); // blitVisibleUs
    view.setUint32(140, 10_000, true); // totalFrameUs
    view.setUint32(316, 500, true); // housekeepingUs
    view.setUint32(324, 2_500, true); // unattributedFrameUs = 10000 − 7500
    const snap = parseFrameMetrics(view.buffer);
    const passes =
      snap.reindexUs +
      snap.decodeUs +
      snap.instanceSnapshotUs +
      snap.textLayoutUs +
      snap.overrideTextUs +
      snap.tilePaintUs +
      snap.phantomUs +
      snap.blitVisibleUs +
      snap.blitChromeUs +
      snap.flushSubmitUs +
      snap.assetUpgradeUs +
      snap.housekeepingUs +
      snap.evictionUs +
      snap.stalenessUs;
    expect(passes).toBe(7_500);
    expect(snap.totalFrameUs - passes).toBe(snap.unattributedFrameUs);
  });
});
