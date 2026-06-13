import { describe, it, expect } from 'vitest';
import {
  decodeLayoutSnapshot,
  createStubReadbackChannel,
} from '../../src/render-core/ReadbackChannel';

/**
 * Hand-build a snapshot buffer matching render-core's `serialize_layout_snapshot`
 * (C.1) byte layout. This is the load-bearing test: it pins the TS decoder to the
 * Rust encoder's exact byte format. Any drift on either side breaks it.
 *
 * Layout (all little-endian):
 *   u32 line_count
 *   per line: f32 block_start, baseline, height, x_origin
 *             u32 pm_start, pm_end, run_count
 *             per run: u32 run_pm_start, run_pm_end | f32 x_offset, width
 */
interface RunSpec {
  pmStart: number;
  pmEnd: number;
  xOffset: number;
  width: number;
}
interface LineSpec {
  blockStart: number;
  baseline: number;
  height: number;
  xOrigin: number;
  pmStart: number;
  pmEnd: number;
  runs: RunSpec[];
}

function buildSnapshot(linesSpec: LineSpec[]): ArrayBuffer {
  let size = 4;
  for (const line of linesSpec) {
    size += 4 * 4 + 4 * 3 + line.runs.length * (4 * 4);
  }
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  let offset = 0;
  view.setUint32(offset, linesSpec.length, true);
  offset += 4;
  for (const line of linesSpec) {
    view.setFloat32(offset, line.blockStart, true);
    offset += 4;
    view.setFloat32(offset, line.baseline, true);
    offset += 4;
    view.setFloat32(offset, line.height, true);
    offset += 4;
    view.setFloat32(offset, line.xOrigin, true);
    offset += 4;
    view.setUint32(offset, line.pmStart, true);
    offset += 4;
    view.setUint32(offset, line.pmEnd, true);
    offset += 4;
    view.setUint32(offset, line.runs.length, true);
    offset += 4;
    for (const run of line.runs) {
      view.setUint32(offset, run.pmStart, true);
      offset += 4;
      view.setUint32(offset, run.pmEnd, true);
      offset += 4;
      view.setFloat32(offset, run.xOffset, true);
      offset += 4;
      view.setFloat32(offset, run.width, true);
      offset += 4;
    }
  }
  return buf;
}

describe('decodeLayoutSnapshot', () => {
  it('decodes a two-line snapshot with multiple runs', () => {
    const buf = buildSnapshot([
      {
        blockStart: 0,
        baseline: 16,
        height: 20,
        xOrigin: 0,
        pmStart: 1,
        pmEnd: 11,
        runs: [
          { pmStart: 1, pmEnd: 6, xOffset: 0, width: 40 },
          { pmStart: 6, pmEnd: 11, xOffset: 40, width: 35 },
        ],
      },
      {
        blockStart: 20,
        baseline: 36,
        height: 24,
        xOrigin: 8,
        pmStart: 12,
        pmEnd: 18,
        runs: [{ pmStart: 12, pmEnd: 18, xOffset: 0, width: 60 }],
      },
    ]);

    const result = decodeLayoutSnapshot(buf);

    expect(result.lines).toHaveLength(2);
    expect(result.writingMode).toBe('horizontal-tb');
    expect(result.truncated).toBe(false);

    const l0 = result.lines[0]!;
    const l1 = result.lines[1]!;

    // Line 0 geometry + PM span.
    expect(l0.blockStart).toBe(0);
    expect(l0.baseline).toBe(16);
    expect(l0.blockSize).toBe(20);
    expect(l0.pmStart).toBe(1);
    expect(l0.pmEnd).toBe(11);
    expect(l0.runs).toHaveLength(2);
    // inlineSize = max(xOffset + width) = 40 + 35 = 75.
    expect(l0.inlineSize).toBe(75);
    // x_origin folds into paragraphIndent.
    expect(l0.paragraphIndent).toBe(0);

    // Run PM spans + widths.
    expect(l0.runs[0]).toMatchObject({ pmStart: 1, pmEnd: 6, inlineSize: 40, blockSize: 20 });
    expect(l0.runs[1]).toMatchObject({ pmStart: 6, pmEnd: 11, inlineSize: 35, blockSize: 20 });

    // Glyph-level fields are defaulted (partial snapshot).
    const r0 = l0.runs[0]!;
    expect(r0.glyphAdvances).toEqual([]);
    expect(r0.sourceText).toBe('');
    expect(r0.graphemeToCodeUnit).toEqual([]);
    expect(r0.graphemeToSourceCodeUnit).toEqual([]);

    // Line 1.
    expect(l1.blockStart).toBe(20);
    expect(l1.baseline).toBe(36);
    expect(l1.blockSize).toBe(24);
    expect(l1.pmStart).toBe(12);
    expect(l1.pmEnd).toBe(18);
    expect(l1.paragraphIndent).toBe(8);
    expect(l1.runs).toHaveLength(1);
    expect(l1.runs[0]).toMatchObject({ pmStart: 12, pmEnd: 18, inlineSize: 60 });

    // Result extents: inlineSize = max(x_origin + line inlineSize) =
    //   line0: 0 + 75 = 75; line1: 8 + 60 = 68 → 75.
    expect(result.inlineSize).toBe(75);
    // blockSize = max(blockStart + blockSize) = max(0+20, 20+24) = 44.
    expect(result.blockSize).toBe(44);
  });

  it('decodes an empty (no-line) snapshot to a zero result', () => {
    const buf = buildSnapshot([]);
    const result = decodeLayoutSnapshot(buf);
    expect(result.lines).toHaveLength(0);
    expect(result.inlineSize).toBe(0);
    expect(result.blockSize).toBe(0);
  });

  it('decodes a too-short buffer (no header) to a zero result', () => {
    const result = decodeLayoutSnapshot(new ArrayBuffer(0));
    expect(result.lines).toHaveLength(0);
    expect(result.inlineSize).toBe(0);
    expect(result.blockSize).toBe(0);
  });
});

describe('createStubReadbackChannel', () => {
  it('returns null from getLayoutSnapshot (graceful degradation)', () => {
    const channel = createStubReadbackChannel();
    expect(channel.getLayoutSnapshot('any-node')).toBeNull();
  });

  it('rejects the async read-backs', async () => {
    const channel = createStubReadbackChannel();
    await expect(channel.textExtents('n')).rejects.toThrow();
    await expect(channel.measureLabel('x', 12)).rejects.toThrow();
  });
});
