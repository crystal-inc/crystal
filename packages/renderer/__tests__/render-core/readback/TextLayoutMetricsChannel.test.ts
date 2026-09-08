import { describe, it, expect, vi } from 'vitest';
import {
  createRenderCoreTextLayoutMetricsTransport,
  createRenderCoreTextLayoutSnapshotTransport,
  createTextLayoutMetricsChannel,
  decodeTextLayoutMetrics,
  TextLayoutMetricsError,
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  TEXT_LAYOUT_METRICS_BYTES,
  TEXT_LAYOUT_METRICS_VERSION,
  type RenderCoreTextMetricsExports,
  type TextLayoutMetricsTransport,
} from '../../../src/render-core/readback/TextLayoutMetricsChannel';
import type { TextLayoutMetricsRequest } from '../../../src/text-metrics/types';

/**
 * A REAL record, captured byte-for-byte from render-core's own
 * `encode_text_layout_metrics` — the payload is the single glyph `A` in the
 * crate-bundled Inter at 100 px, measured at revision 7.
 *
 * This is the load-bearing fixture: it pins the TypeScript decoder to the Rust
 * encoder's exact byte layout. Nothing in either toolchain notices when the two
 * drift — the wrong numbers would simply appear on the canvas — so a captured
 * record is worth more here than one this test could compose for itself.
 *
 * Decoded, it says: version 1, revision 7, logical 68.99 × 121, first line
 * 121 tall with its baseline 96.88 down, ink at (1, 23) sized 67 × 75.
 */
const RUST_RECORD_A = new Uint8Array([
  1,
  0,
  0,
  0, // version
  7,
  0,
  0,
  0, // revision
  225,
  250,
  137,
  66, // logical_width   68.99
  0,
  0,
  242,
  66, // logical_height  121
  1,
  0,
  0,
  0, // has_first_line
  0,
  0,
  242,
  66, // first_line_block_size          121
  0,
  194,
  193,
  66, // first_line_baseline_from_top 96.88
  1,
  0,
  0,
  0, // has_ink_bounds
  0,
  0,
  128,
  63, // ink_x       1
  0,
  0,
  184,
  65, // ink_y      23
  0,
  0,
  134,
  66, // ink_width  67
  0,
  0,
  150,
  66, // ink_height 75
]);

interface RecordFields {
  version?: number;
  revision?: number;
  logicalWidth?: number;
  logicalHeight?: number;
  firstLine?: { blockSize: number; baselineFromTop: number } | null;
  inkBounds?: { x: number; y: number; width: number; height: number } | null;
}

/** Compose a record with the same layout, for the cases Rust would not emit. */
function record(fields: RecordFields = {}): Uint8Array {
  const bytes = new Uint8Array(TEXT_LAYOUT_METRICS_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, fields.version ?? TEXT_LAYOUT_METRICS_VERSION, true);
  view.setUint32(4, fields.revision ?? 1, true);
  view.setFloat32(8, fields.logicalWidth ?? 10, true);
  view.setFloat32(12, fields.logicalHeight ?? 20, true);
  const firstLine =
    fields.firstLine === undefined
      ? { blockSize: 20, baselineFromTop: 16 }
      : fields.firstLine;
  view.setUint32(16, firstLine === null ? 0 : 1, true);
  view.setFloat32(20, firstLine?.blockSize ?? 0, true);
  view.setFloat32(24, firstLine?.baselineFromTop ?? 0, true);
  const ink =
    fields.inkBounds === undefined
      ? { x: 0, y: 0, width: 10, height: 20 }
      : fields.inkBounds;
  view.setUint32(28, ink === null ? 0 : 1, true);
  view.setFloat32(32, ink?.x ?? 0, true);
  view.setFloat32(36, ink?.y ?? 0, true);
  view.setFloat32(40, ink?.width ?? 0, true);
  view.setFloat32(44, ink?.height ?? 0, true);
  return bytes;
}

function request(
  overrides: Partial<TextLayoutMetricsRequest> = {},
): TextLayoutMetricsRequest {
  return {
    nodeId: 'node-1',
    revision: 1,
    document: new Uint8Array([1, 2, 3, 4]),
    autoResize: 'auto-both',
    boxWidth: 0,
    boxHeight: 0,
    ...overrides,
  };
}

describe('decodeTextLayoutMetrics', () => {
  it('decodes a record captured from render-core byte for byte', () => {
    const metrics = decodeTextLayoutMetrics(RUST_RECORD_A);
    expect(metrics.revision).toBe(7);
    expect(metrics.logicalSize.width).toBeCloseTo(68.99, 2);
    expect(metrics.logicalSize.height).toBe(121);
    expect(metrics.firstLine).not.toBeNull();
    expect(metrics.firstLine?.blockSize).toBe(121);
    expect(metrics.firstLine?.baselineFromTop).toBeCloseTo(96.88, 2);
    expect(metrics.inkBounds).toEqual({ x: 1, y: 23, width: 67, height: 75 });
  });

  it('reads the absent-value flags rather than the zero-filled slots', () => {
    const metrics = decodeTextLayoutMetrics(
      record({ firstLine: null, inkBounds: null }),
    );
    expect(metrics.firstLine).toBeNull();
    expect(metrics.inkBounds).toBeNull();
    // The logical box is still a real measurement — whitespace occupies width
    // even though it paints no ink.
    expect(metrics.logicalSize).toEqual({ width: 10, height: 20 });
  });

  it('accepts ink that sits outside the logical box', () => {
    // Legal overhang: a swash past the right edge, an accent above the top.
    // This is exactly what paint invalidation needs to see, so it must survive
    // the wire rather than being clamped or rejected.
    const metrics = decodeTextLayoutMetrics(
      record({
        logicalWidth: 100,
        logicalHeight: 50,
        inkBounds: { x: -4, y: -12, width: 130, height: 90 },
      }),
    );
    expect(metrics.inkBounds).toEqual({
      x: -4,
      y: -12,
      width: 130,
      height: 90,
    });
  });

  it('rejects a wire version it does not know instead of reading it anyway', () => {
    expect(() => decodeTextLayoutMetrics(record({ version: 2 }))).toThrow(
      TextLayoutMetricsError,
    );
    expect(() => decodeTextLayoutMetrics(record({ version: 0 }))).toThrow(
      /unknown wire version 0/,
    );
  });

  it('rejects a record shorter than the fixed layout', () => {
    expect(() =>
      decodeTextLayoutMetrics(
        RUST_RECORD_A.slice(0, TEXT_LAYOUT_METRICS_BYTES - 1),
      ),
    ).toThrow(/expected at least 48/);
    expect(() => decodeTextLayoutMetrics(new Uint8Array(0))).toThrow(
      TextLayoutMetricsError,
    );
  });

  it('rejects a non-finite field rather than passing NaN into geometry', () => {
    for (const [label, bytes] of [
      ['logicalWidth', record({ logicalWidth: Number.NaN })],
      ['logicalHeight', record({ logicalHeight: Number.POSITIVE_INFINITY })],
      [
        'firstLine.blockSize',
        record({ firstLine: { blockSize: Number.NaN, baselineFromTop: 1 } }),
      ],
      [
        'inkBounds.width',
        record({ inkBounds: { x: 0, y: 0, width: Number.NaN, height: 1 } }),
      ],
    ] as const) {
      expect(() => decodeTextLayoutMetrics(bytes), label).toThrow(
        TextLayoutMetricsError,
      );
    }
  });

  it('reads every field from its own offset', () => {
    // Each field gets a DISTINCT value, so a decoder that read any of them one
    // slot along would report a neighbour's number. The captured record above
    // cannot catch that on its own: its height and first-line block size are
    // both 121, and both presence flags are 1.
    const metrics = decodeTextLayoutMetrics(
      record({
        revision: 3,
        logicalWidth: 11,
        logicalHeight: 22,
        firstLine: { blockSize: 33, baselineFromTop: 44 },
        inkBounds: { x: 55, y: 66, width: 77, height: 88 },
      }),
    );
    expect(metrics).toEqual({
      revision: 3,
      logicalSize: { width: 11, height: 22 },
      firstLine: { blockSize: 33, baselineFromTop: 44 },
      inkBounds: { x: 55, y: 66, width: 77, height: 88 },
    });
  });

  it('reads each presence flag from its own slot, not from the value beside it', () => {
    // Both flags are 0 while every value slot holds a NON-ZERO number. A
    // decoder reading a flag one slot along would find that number, decide the
    // field is present, and hand geometry a box that was never measured.
    const bytes = record({ inkBounds: { x: 5, y: 6, width: 10, height: 20 } });
    const view = new DataView(bytes.buffer);
    view.setUint32(16, 0, true); // has_first_line = 0, block size stays 20
    view.setUint32(28, 0, true); // has_ink_bounds = 0, ink x stays 5
    // Every slot a mis-offset read could land on is non-zero, so it would be
    // mistaken for a set flag.
    for (const offset of [12, 20, 24, 32]) {
      expect(view.getFloat32(offset, true), `offset ${offset}`).not.toBe(0);
    }

    const metrics = decodeTextLayoutMetrics(bytes);
    expect(metrics.firstLine).toBeNull();
    expect(metrics.inkBounds).toBeNull();
  });

  it('decodes a view into a larger buffer without reading past its window', () => {
    // `HEAPU8.slice` returns a fresh array, but a caller could hand a subarray
    // of the wasm heap; a decoder that ignored byteOffset would read garbage.
    const heap = new Uint8Array(TEXT_LAYOUT_METRICS_BYTES + 16);
    heap.fill(0xff);
    heap.set(RUST_RECORD_A, 8);
    const metrics = decodeTextLayoutMetrics(
      heap.subarray(8, 8 + TEXT_LAYOUT_METRICS_BYTES),
    );
    expect(metrics.revision).toBe(7);
    expect(metrics.logicalSize.height).toBe(121);
  });
});

/** A minimal fake wasm module that records the call order. */
function fakeModule(
  result: Uint8Array | null,
  calls: string[] = [],
): RenderCoreTextMetricsExports & { calls: string[] } {
  const heap = new Uint8Array(4096);
  return {
    calls,
    HEAPU8: heap,
    _malloc(n: number) {
      calls.push(`malloc:${n}`);
      return 1024;
    },
    _free(p: number) {
      calls.push(`free:${p}`);
    },
    _text_layout_metrics(
      ptr: number,
      len: number,
      boxW: number,
      boxH: number,
      revision: number,
    ) {
      calls.push(`measure:${ptr}:${len}:${boxW}:${boxH}:${revision}`);
      if (result === null) return 0;
      heap.set(result, 2048);
      return 2048;
    },
    _text_layout_metrics_len() {
      calls.push('len');
      return result === null ? 0 : result.length;
    },
    _text_layout_payload_snapshot(
      ptr: number,
      len: number,
      boxW: number,
      boxH: number,
      revision: number,
    ) {
      calls.push(`snapshot:${ptr}:${len}:${boxW}:${boxH}:${revision}`);
      if (result === null) return 0;
      heap.set(result, 2048);
      return 2048;
    },
    _text_layout_payload_snapshot_len() {
      calls.push('snapshot-len');
      return result === null ? 0 : result.length;
    },
  };
}

describe('createRenderCoreTextLayoutMetricsTransport', () => {
  it('copies the document onto the heap, measures, and reads the length AFTER', () => {
    const calls: string[] = [];
    const mod = fakeModule(RUST_RECORD_A, calls);
    const transport = createRenderCoreTextLayoutMetricsTransport(mod);

    const out = transport(new Uint8Array([9, 8, 7]), 120, 40, 7);

    expect(out).not.toBeNull();
    expect(Array.from(out!)).toEqual(Array.from(RUST_RECORD_A));
    expect(mod.HEAPU8.subarray(1024, 1027)).toEqual(new Uint8Array([9, 8, 7]));
    // The length getter reports the length of the LAST measure, so reading it
    // first would return the PREVIOUS call's length.
    expect(calls).toEqual([
      'malloc:3',
      'measure:1024:3:120:40:7',
      'len',
      'free:1024',
    ]);
  });

  it('returns the bytes as a COPY, not a view onto the heap', () => {
    const mod = fakeModule(RUST_RECORD_A);
    const out = createRenderCoreTextLayoutMetricsTransport(mod)(
      new Uint8Array([1]),
      0,
      0,
      7,
    )!;
    // The static result buffer is overwritten by the next measurement, and the
    // heap itself can be detached by memory growth on any later wasm call.
    mod.HEAPU8.fill(0);
    expect(decodeTextLayoutMetrics(out).revision).toBe(7);
  });

  it('frees the document even when the renderer could not measure', () => {
    const calls: string[] = [];
    const mod = fakeModule(null, calls);
    const out = createRenderCoreTextLayoutMetricsTransport(mod)(
      new Uint8Array([1, 2]),
      0,
      0,
      1,
    );
    expect(out).toBeNull();
    expect(calls.at(-1)).toBe('free:1024');
  });

  it('does not call the renderer for an empty document', () => {
    const calls: string[] = [];
    const mod = fakeModule(RUST_RECORD_A, calls);
    expect(
      createRenderCoreTextLayoutMetricsTransport(mod)(
        new Uint8Array(0),
        0,
        0,
        1,
      ),
    ).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('createRenderCoreTextLayoutSnapshotTransport', () => {
  it('copies an occurrence payload and reads snapshot length after the call', () => {
    const calls: string[] = [];
    const mod = fakeModule(new Uint8Array([4, 3, 2, 1]), calls);
    const output = createRenderCoreTextLayoutSnapshotTransport(mod)(
      new Uint8Array([9, 8]),
      32,
      180,
      11,
    );
    expect(output).toEqual(new Uint8Array([4, 3, 2, 1]));
    expect(calls).toEqual([
      'malloc:2',
      'snapshot:1024:2:32:180:11',
      'snapshot-len',
      'free:1024',
    ]);
  });
});

describe('createTextLayoutMetricsChannel', () => {
  const noFonts = () => 0;

  it('measures through the transport and returns the decoded metrics', () => {
    const transport = vi.fn<TextLayoutMetricsTransport>(() => RUST_RECORD_A);
    const provider = createTextLayoutMetricsChannel(transport, noFonts);

    const document = new Uint8Array([4, 5, 6]);
    const metrics = provider.measureText(
      request({ revision: 7, document, boxWidth: 300, boxHeight: 120 }),
    );

    expect(transport).toHaveBeenCalledWith(document, 300, 120, 7);
    expect(metrics.logicalSize.width).toBeCloseTo(68.99, 2);
    expect(metrics.revision).toBe(7);
  });

  it('interns fonts through the provider that will resolve them', () => {
    // The fontId space belongs to the provider — a request built with any other
    // numbering is not this provider's to measure.
    const resolveFontId = vi.fn(() => 12);
    const provider = createTextLayoutMetricsChannel(
      () => RUST_RECORD_A,
      resolveFontId,
    );
    expect(provider.internFont('Inter', 700, true)).toBe(12);
    expect(resolveFontId).toHaveBeenCalledWith('Inter', 700, true);
  });

  it('throws rather than estimating when the renderer could not measure', () => {
    const provider = createTextLayoutMetricsChannel(() => null, noFonts);
    expect(() => provider.measureText(request({ nodeId: 'text-9' }))).toThrow(
      /could not measure node text-9/,
    );
  });

  it('admits documents below and at the synchronous byte limit', () => {
    const transport = vi.fn<TextLayoutMetricsTransport>(() => RUST_RECORD_A);
    const provider = createTextLayoutMetricsChannel(transport, noFonts);

    for (const byteLength of [
      MAX_SYNC_TEXT_MEASUREMENT_BYTES - 1,
      MAX_SYNC_TEXT_MEASUREMENT_BYTES,
    ]) {
      provider.measureText(
        request({ revision: 7, document: new Uint8Array(byteLength) }),
      );
    }
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('reports a typed limit failure without calling the synchronous transport', () => {
    const transport = vi.fn<TextLayoutMetricsTransport>(() => RUST_RECORD_A);
    const provider = createTextLayoutMetricsChannel(transport, noFonts);
    let failure: unknown;
    try {
      provider.measureText(
        request({
          document: new Uint8Array(MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1),
        }),
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(String(failure)).toContain(`${MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1}`);
    expect(String(failure)).toContain(`${MAX_SYNC_TEXT_MEASUREMENT_BYTES}`);
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses metrics whose revision is not the one it asked about', () => {
    // The renderer ECHOES the request revision, so a mismatch means the record
    // describes some other state. This is the whole point of carrying one.
    const provider = createTextLayoutMetricsChannel(
      () => record({ revision: 4 }),
      noFonts,
    );
    expect(() => provider.measureText(request({ revision: 5 }))).toThrow(
      /stale metrics for node node-1: asked for revision 5, got 4/,
    );
  });

  it('refuses a revision that cannot survive the u32 wire', () => {
    const provider = createTextLayoutMetricsChannel(
      () => RUST_RECORD_A,
      noFonts,
    );
    for (const revision of [-1, 1.5, 2 ** 32, Number.NaN]) {
      expect(() => provider.measureText(request({ revision }))).toThrow(
        /is not a u32/,
      );
    }
  });

  it('refuses a non-finite constraint box', () => {
    const provider = createTextLayoutMetricsChannel(
      () => RUST_RECORD_A,
      noFonts,
    );
    expect(() =>
      provider.measureText(request({ boxWidth: Number.NaN })),
    ).toThrow(/is not finite/);
    expect(() =>
      provider.measureText(request({ boxHeight: Number.POSITIVE_INFINITY })),
    ).toThrow(/is not finite/);
  });

  it('propagates a decode failure instead of swallowing it', () => {
    const provider = createTextLayoutMetricsChannel(
      () => record({ version: 99 }),
      noFonts,
    );
    expect(() => provider.measureText(request())).toThrow(
      TextLayoutMetricsError,
    );
  });
});
