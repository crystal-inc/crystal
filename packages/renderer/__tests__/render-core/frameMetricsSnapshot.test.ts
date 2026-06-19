import { describe, it, expect } from 'vitest';
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  type FrameMetricsSnapshot,
} from '../../src/render-core/FrameMetricsSnapshot';

/**
 * Build the exact 156-byte little-endian buffer render-core's
 * `read_frame_metrics` emits: 15 leading u32, then 6 f64 (VRAM byte figures),
 * then 11 u32 (per-pass timing µs, appended after VRAM), then 1 trailing u32
 * (`imageUploads`, 8e.2, appended at the end). Pins the TS parser to the Rust
 * encoder's byte layout — a field reorder / type change on either side fails here.
 */
function buildBuffer(
  leadingU32: readonly number[],
  f64: readonly number[],
  timingU32: readonly number[],
  trailingU32: readonly number[],
): ArrayBuffer {
  expect(leadingU32.length).toBe(15);
  expect(f64.length).toBe(6);
  expect(timingU32.length).toBe(11);
  expect(trailingU32.length).toBe(3);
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
    );
    expect(parseFrameMetrics(buf).vramResourceBytes).toBe(fiveGiB);
  });

  it('decodes an all-zero buffer (pre-first-frame / uninitialized core)', () => {
    const buf = new ArrayBuffer(FRAME_METRICS_BYTES);
    const snap = parseFrameMetrics(buf);
    expect(Object.values(snap).every((v) => v === 0)).toBe(true);
  });

  it('throws on a short buffer (parser/encoder drift)', () => {
    expect(() => parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES - 1))).toThrow(
      /too short/,
    );
  });
});
