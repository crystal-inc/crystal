import { describe, it, expect } from 'vitest';
import {
  decodeLayoutSnapshot,
  decodeCanonicalLayoutSnapshot,
  decodeSampledPixel,
  createRenderCoreReadbackChannel,
  createStubReadbackChannel,
  LAYOUT_SNAPSHOT_VERSION,
  type RenderCoreReadbackExports,
} from '../../../src/render-core/readback/ReadbackChannel';
import {
  mapPMPosToLayout,
  expandSelectionToWord,
} from '../../../src/shapes/text/caretPosition';

/**
 * Hand-build a snapshot buffer matching render-core's `serialize_layout_snapshot`
 * (9b.8) byte layout. This is the load-bearing test: it pins the TS decoder to
 * the Rust encoder's exact byte format. Any drift on either side breaks it.
 *
 * Layout (all little-endian):
 *   u8  version
 *   u32 line_count
 *   per line: f32 block_start, baseline, height, x_origin
 *             u32 pm_start, pm_end, run_count
 *             per run: u32 run_pm_start, run_pm_end | f32 x_offset, width
 *                      u32 source_text_len | u8[source_text_len]
 *                      u32 painted_text_len | u8[painted_text_len]
 *                      u32 step_count | per step: u32 source_cu | f32 advance
 */
interface RunSpec {
  pmStart: number;
  pmEnd: number;
  xOffset: number;
  width: number;
  sourceText: string;
  paintedText?: string;
  /** One (sourceCodeUnit, advance) per source code unit. */
  steps: { sourceCodeUnit: number; advance: number }[];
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

function buildSnapshot(linesSpec: LineSpec[], revision = 7): ArrayBuffer {
  const enc = new TextEncoder();
  const runSrcBytes = linesSpec.map((l) =>
    l.runs.map((r) => enc.encode(r.sourceText)),
  );
  const runPaintedBytes = linesSpec.map((l) =>
    l.runs.map((r) => enc.encode(r.paintedText ?? r.sourceText)),
  );
  let size = 1 + 8 + 4; // version + revision + line_count
  linesSpec.forEach((line, li) => {
    size += 4 * 4 + 4 * 3; // line geom + pm_start/pm_end/run_count
    line.runs.forEach((run, ri) => {
      size += 4 * 4; // pm_start/pm_end/x_offset/width
      size += 4 + runSrcBytes[li]![ri]!.length; // source_text_len + bytes
      size += 4 + runPaintedBytes[li]![ri]!.length; // painted_text_len + bytes
      size += 4 + run.steps.length * (4 + 4); // step_count + steps
    });
  });
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let offset = 0;
  view.setUint8(offset, LAYOUT_SNAPSHOT_VERSION);
  offset += 1;
  view.setBigUint64(offset, BigInt(revision), true);
  offset += 8;
  view.setUint32(offset, linesSpec.length, true);
  offset += 4;
  linesSpec.forEach((line, li) => {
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
    line.runs.forEach((run, ri) => {
      view.setUint32(offset, run.pmStart, true);
      offset += 4;
      view.setUint32(offset, run.pmEnd, true);
      offset += 4;
      view.setFloat32(offset, run.xOffset, true);
      offset += 4;
      view.setFloat32(offset, run.width, true);
      offset += 4;
      const src = runSrcBytes[li]![ri]!;
      view.setUint32(offset, src.length, true);
      offset += 4;
      bytes.set(src, offset);
      offset += src.length;
      const painted = runPaintedBytes[li]![ri]!;
      view.setUint32(offset, painted.length, true);
      offset += 4;
      bytes.set(painted, offset);
      offset += painted.length;
      view.setUint32(offset, run.steps.length, true);
      offset += 4;
      for (const step of run.steps) {
        view.setUint32(offset, step.sourceCodeUnit, true);
        offset += 4;
        view.setFloat32(offset, step.advance, true);
        offset += 4;
      }
    });
  });
  return buf;
}

/** One step per code unit of `sourceText`, advancing `perUnit` px each. */
function uniformSteps(sourceText: string, perUnit: number): RunSpec['steps'] {
  const steps: RunSpec['steps'] = [];
  for (let i = 0; i < sourceText.length; i++) {
    steps.push({ sourceCodeUnit: i, advance: (i + 1) * perUnit });
  }
  return steps;
}

describe('decodeLayoutSnapshot', () => {
  it('carries the exact render-core content revision', () => {
    expect(decodeCanonicalLayoutSnapshot(buildSnapshot([], 42))?.revision).toBe(
      42,
    );
  });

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
          {
            pmStart: 1,
            pmEnd: 6,
            xOffset: 0,
            width: 40,
            sourceText: 'Hello',
            steps: uniformSteps('Hello', 8),
          },
          {
            pmStart: 6,
            pmEnd: 11,
            xOffset: 40,
            width: 35,
            sourceText: 'World',
            steps: uniformSteps('World', 7),
          },
        ],
      },
      {
        blockStart: 20,
        baseline: 36,
        height: 24,
        xOrigin: 8,
        pmStart: 12,
        pmEnd: 18,
        runs: [
          {
            pmStart: 12,
            pmEnd: 18,
            xOffset: 0,
            width: 60,
            sourceText: 'foobar',
            steps: uniformSteps('foobar', 10),
          },
        ],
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
    expect(l0.runs[0]).toMatchObject({
      pmStart: 1,
      pmEnd: 6,
      inlineSize: 40,
      blockSize: 20,
    });
    expect(l0.runs[1]).toMatchObject({
      pmStart: 6,
      pmEnd: 11,
      inlineSize: 35,
      blockSize: 20,
    });

    // Glyph-level fields are carried (glyph-complete snapshot).
    const r0 = l0.runs[0]!;
    expect(r0.sourceText).toBe('Hello');
    expect(r0.glyphAdvances).toEqual([8, 16, 24, 32, 40]);
    // graphemeToSourceCodeUnit: one per step + a trailing boundary.
    expect(r0.graphemeToSourceCodeUnit).toEqual([0, 1, 2, 3, 4, 5]);
    // graphemeToCodeUnit (painted side) stays empty on the read-back path.
    expect(r0.graphemeToCodeUnit).toEqual([]);

    // Line 1.
    expect(l1.blockStart).toBe(20);
    expect(l1.baseline).toBe(36);
    expect(l1.blockSize).toBe(24);
    expect(l1.pmStart).toBe(12);
    expect(l1.pmEnd).toBe(18);
    expect(l1.paragraphIndent).toBe(8);
    expect(l1.runs).toHaveLength(1);
    expect(l1.runs[0]).toMatchObject({
      pmStart: 12,
      pmEnd: 18,
      inlineSize: 60,
    });

    // Result extents: inlineSize = max(x_origin + line inlineSize) =
    //   line0: 0 + 75 = 75; line1: 8 + 60 = 68 → 75.
    expect(result.inlineSize).toBe(75);
    // blockSize = max(blockStart + blockSize) = max(0+20, 20+24) = 44.
    expect(result.blockSize).toBe(44);
  });

  it('keeps authored PM source while exposing the exact textCase-painted run', () => {
    const layout = decodeLayoutSnapshot(
      buildSnapshot([
        {
          blockStart: 0,
          baseline: 16,
          height: 20,
          xOrigin: 0,
          pmStart: 1,
          pmEnd: 4,
          runs: [
            {
              pmStart: 1,
              pmEnd: 4,
              xOffset: 0,
              width: 30,
              sourceText: 'aßb',
              paintedText: 'ASSB',
              steps: uniformSteps('aßb', 10),
            },
          ],
        },
      ]),
    );
    expect(layout.lines[0]!.runs[0]).toMatchObject({
      sourceText: 'aßb',
      text: 'ASSB',
      pmStart: 1,
      pmEnd: 4,
    });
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

  it('fails closed on a wrong version byte', () => {
    const buf = buildSnapshot([
      {
        blockStart: 0,
        baseline: 16,
        height: 20,
        xOrigin: 0,
        pmStart: 1,
        pmEnd: 6,
        runs: [
          {
            pmStart: 1,
            pmEnd: 6,
            xOffset: 0,
            width: 40,
            sourceText: 'Hello',
            steps: uniformSteps('Hello', 8),
          },
        ],
      },
    ]);
    // Corrupt the version byte → decoder returns a zero result (no mis-parse).
    new DataView(buf).setUint8(0, LAYOUT_SNAPSHOT_VERSION + 1);
    const result = decodeLayoutSnapshot(buf);
    expect(result.lines).toHaveLength(0);
  });
});

describe('revision-gated layout readback', () => {
  it('accepts only the expected revision and rejects stale snapshots', () => {
    const encoded = new Uint8Array(buildSnapshot([], 9));
    const ptr = 32;
    const heap = new Uint8Array(ptr + encoded.length);
    heap.set(encoded, ptr);
    const mod = {
      _text_layout_snapshot: () => ptr,
      _text_layout_snapshot_len: () => encoded.length,
      _measure_label: () => 0,
      _sample_pixels: () => 0,
      _sample_pixels_len: () => 0,
      _malloc: () => 0,
      _free: () => {},
      HEAPU8: heap,
    } satisfies RenderCoreReadbackExports;
    const channel = createRenderCoreReadbackChannel(mod, () => 1);
    expect(channel.getLayoutSnapshot('node', 9)).not.toBeNull();
    expect(channel.getLayoutSnapshot('node', 10)).toBeNull();
  });

  it('does not accept an identity-less v2 snapshot as current', () => {
    const old = new Uint8Array([2, 0, 0, 0, 0]);
    expect(decodeCanonicalLayoutSnapshot(old.buffer)).toBeNull();
  });
});

describe('decoded snapshot drives the caret helpers (glyph-complete)', () => {
  // 'Hello' run with per-char advances [8,16,24,32,40] — uniform suffices to
  // prove the mappers index BETWEEN glyphs (not just at run boundaries).
  const layout = decodeLayoutSnapshot(
    buildSnapshot([
      {
        blockStart: 0,
        baseline: 16,
        height: 20,
        xOrigin: 0,
        pmStart: 1,
        pmEnd: 11,
        runs: [
          {
            pmStart: 1,
            pmEnd: 6,
            xOffset: 0,
            width: 40,
            sourceText: 'Hello',
            steps: uniformSteps('Hello', 8),
          },
          {
            pmStart: 6,
            pmEnd: 11,
            xOffset: 40,
            width: 35,
            sourceText: 'World',
            steps: uniformSteps('World', 7),
          },
        ],
      },
    ]),
  );

  it('positions the caret mid-word from the snapshot advances', () => {
    // pm 3 = before the 3rd char ('l') → run-local offset 2 → advances[1] = 16.
    const caret = mapPMPosToLayout({
      pmPos: 3,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(0);
    expect(caret.inlineStart).toBeCloseTo(16, 3);
  });

  it('positions the caret across a run boundary', () => {
    // Runs: 'Hello' pm 1..6, 'World' pm 6..11. pm 6 = start of the bold 'World'
    // run → priorRuns inlineSize (40) + 0.
    const caret = mapPMPosToLayout({
      pmPos: 6,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBeCloseTo(40, 3);
    // pm 8 = 3rd char of 'World' ('r') → 40 + advances[1] = 40 + 14 = 54.
    const caret2 = mapPMPosToLayout({
      pmPos: 8,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret2.inlineStart).toBeCloseTo(54, 3);
  });

  it('preserves an explicit painted gap between mixed runs', () => {
    const gapped = decodeLayoutSnapshot(
      buildSnapshot([
        {
          blockStart: 30,
          baseline: 46,
          height: 20,
          xOrigin: 25,
          pmStart: 1,
          pmEnd: 3,
          runs: [
            {
              pmStart: 1,
              pmEnd: 2,
              xOffset: 4,
              width: 10,
              sourceText: 'A',
              steps: uniformSteps('A', 10),
            },
            {
              pmStart: 2,
              pmEnd: 3,
              xOffset: 31,
              width: 8,
              sourceText: 'V',
              steps: uniformSteps('V', 8),
            },
          ],
        },
      ]),
    );
    const caret = mapPMPosToLayout({
      pmPos: 2,
      layout: gapped,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBe(56); // painted line x=25 + run x=31
    expect(caret.blockStart).toBe(30);
  });

  it('expands selection to a word using the decoded sourceText', () => {
    // A space-separated layout so the word boundary is real: 'Hello ' (pm 1..7)
    // then 'World' (pm 7..12). Double-click inside 'Hello' (pm 3) selects [1, 6).
    const spaced = decodeLayoutSnapshot(
      buildSnapshot([
        {
          blockStart: 0,
          baseline: 16,
          height: 20,
          xOrigin: 0,
          pmStart: 1,
          pmEnd: 12,
          runs: [
            {
              pmStart: 1,
              pmEnd: 7,
              xOffset: 0,
              width: 48,
              sourceText: 'Hello ',
              steps: uniformSteps('Hello ', 8),
            },
            {
              pmStart: 7,
              pmEnd: 12,
              xOffset: 48,
              width: 35,
              sourceText: 'World',
              steps: uniformSteps('World', 7),
            },
          ],
        },
      ]),
    );
    const word = expandSelectionToWord({ pmPos: 3, layout: spaced });
    expect(word).toEqual({ from: 1, to: 6 });
  });
});

describe('decodeSampledPixel (eyedropper, 9b.7)', () => {
  it('decodes the leading RGBA8888 pixel to normalized 0–1 channels', () => {
    // Opaque red, top-left first. A multi-pixel buffer's first 4 bytes are the
    // pixel at the read origin (row-major, top-left first — matches the Rust
    // encoder's `read_pixels`).
    const rgba = decodeSampledPixel(
      new Uint8Array([255, 0, 0, 255, 1, 2, 3, 4]),
    );
    expect(rgba).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('decodes a mid-range pixel exactly (÷255)', () => {
    const rgba = decodeSampledPixel(new Uint8Array([128, 64, 32, 0]));
    expect(rgba).not.toBeNull();
    expect(rgba!.r).toBeCloseTo(128 / 255, 6);
    expect(rgba!.g).toBeCloseTo(64 / 255, 6);
    expect(rgba!.b).toBeCloseTo(32 / 255, 6);
    expect(rgba!.a).toBe(0);
  });

  it('returns null for a too-short (failed / out-of-bounds) read', () => {
    expect(decodeSampledPixel(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodeSampledPixel(new Uint8Array([]))).toBeNull();
  });
});

describe('samplePixel over a mock render-core module', () => {
  /**
   * Mock the `_sample_pixels` exports + a heap. The mock writes the colour bytes
   * at a known pointer and reports the length, mirroring the wasm static-buffer
   * convention; `samplePixel` must read 4 bytes off the heap and decode them.
   */
  function mockModule(pixel: number[]): {
    mod: RenderCoreReadbackExports;
    calls: { x: number; y: number; w: number; h: number }[];
  } {
    const PTR = 64;
    const heap = new Uint8Array(256);
    heap.set(pixel, PTR);
    const calls: { x: number; y: number; w: number; h: number }[] = [];
    const mod: RenderCoreReadbackExports = {
      _text_layout_snapshot: () => 0,
      _text_layout_snapshot_len: () => 0,
      _measure_label: () => 0,
      _sample_pixels: (x, y, w, h) => {
        calls.push({ x, y, w, h });
        return PTR;
      },
      _sample_pixels_len: () => pixel.length,
      _malloc: () => 0,
      _free: () => {},
      HEAPU8: heap,
    };
    return { mod, calls };
  }

  it('reads a 1×1 device-pixel rect at the rounded coord and decodes it', () => {
    const { mod, calls } = mockModule([0, 255, 0, 255]); // opaque green
    const channel = createRenderCoreReadbackChannel(mod, () => undefined);
    const rgba = channel.samplePixel(12.4, 34.7);
    expect(rgba).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    // 1×1 read at the rounded coord.
    expect(calls).toEqual([{ x: 12, y: 35, w: 1, h: 1 }]);
  });

  it('copies a tightly packed pixel region and rejects incomplete reads', () => {
    const { mod, calls } = mockModule([255, 0, 0, 255, 0, 255, 0, 255]);
    const channel = createRenderCoreReadbackChannel(mod, () => undefined);
    const pixels = channel.sampleRegion!(12, 34, 2, 1);
    expect(pixels).toEqual(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]));
    mod.HEAPU8.fill(0);
    expect(pixels?.[0]).toBe(255);
    expect(calls).toEqual([{ x: 12, y: 34, w: 2, h: 1 }]);
    expect(channel.sampleRegion!(12, 34, 3, 1)).toBeNull();
  });

  it('returns null when the wasm read reports zero length (out of bounds)', () => {
    const { mod } = mockModule([]);
    const channel = createRenderCoreReadbackChannel(mod, () => undefined);
    expect(channel.samplePixel(0, 0)).toBeNull();
  });
});

describe('createStubReadbackChannel', () => {
  it('returns null from getLayoutSnapshot (graceful degradation)', () => {
    const channel = createStubReadbackChannel();
    expect(channel.getLayoutSnapshot('any-node', 1)).toBeNull();
  });

  it('returns null from samplePixel (no painted surface)', () => {
    const channel = createStubReadbackChannel();
    expect(channel.samplePixel(0, 0)).toBeNull();
  });

  it('rejects async label measurement', async () => {
    const channel = createStubReadbackChannel();
    await expect(channel.measureLabel('x', 12)).rejects.toThrow();
  });
});
