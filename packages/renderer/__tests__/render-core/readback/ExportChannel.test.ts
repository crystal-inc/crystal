import { describe, it, expect } from 'vitest';
import type { ExportError, ExportResult } from '@repo/engine/export';
import {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  createStubExportChannel,
  EXPORT_FORMAT_CODE,
  DEFAULT_JPEG_QUALITY,
  type RenderCoreExportExports,
  type RenderCoreAsyncExport,
} from '../../../src/render-core/readback/ExportChannel';

/**
 * Mock the `_export_node` exports + a heap. The mock writes a known byte sequence
 * at a fixed pointer and reports its length, mirroring the wasm static-buffer
 * convention; `exportNode` must read exactly those bytes off the heap. This is the
 * load-bearing test: it pins the TS binding to the Rust byte contract (the same
 * shape as `readback.test.ts`'s `samplePixel` mock).
 */
function mockModule(payload: number[], pdfPayload: number[] = []): {
  mod: RenderCoreExportExports;
  calls: { id: number; scale: number; format: number; quality: number; contentsOnly: number }[];
  pdfCalls: { id: number; contentsOnly: number }[];
} {
  const PTR = 128;
  const PDF_PTR = 512;
  const heap = new Uint8Array(1024);
  heap.set(payload, PTR);
  heap.set(pdfPayload, PDF_PTR);
  const calls: { id: number; scale: number; format: number; quality: number; contentsOnly: number }[] = [];
  const pdfCalls: { id: number; contentsOnly: number }[] = [];
  const mod: RenderCoreExportExports = {
    _export_node: (id, scale, format, quality, contentsOnly) => {
      calls.push({ id, scale, format, quality, contentsOnly });
      return PTR;
    },
    _export_node_len: () => payload.length,
    // PDF is a SEPARATE FFI (no scale/format/quality — vector, resolution-independent).
    _export_node_pdf: (id, contentsOnly) => {
      pdfCalls.push({ id, contentsOnly });
      return PDF_PTR;
    },
    _export_node_pdf_len: () => pdfPayload.length,
    HEAPU8: heap,
  };
  return { mod, calls, pdfCalls };
}

// A minimal, valid-looking PNG magic + a few bytes — the channel is format-opaque
// (the bytes are whatever Rust encoded), so any distinctive sequence pins the copy.
const FAKE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03];
const FAKE_JPG = [0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb];
// `%PDF-1.7` magic — the vector PDF the krilla emitter serializes (the channel is
// byte-opaque; this sequence pins the copy off the heap for the PDF path).
const FAKE_PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];

/** Narrow an {@link ExportResult} to its bytes, throwing a legible message on the
 *  error tag so a wrong outcome fails with the reason, not a `undefined` access. */
function okBytes(result: ExportResult): Uint8Array {
  if (!result.ok) throw new Error(`expected ok, got error ${JSON.stringify(result.error)}`);
  return result.bytes;
}
/** Narrow to the error tag (the never-silent outcome the bounding tests assert). */
function errorOf(result: ExportResult): ExportError {
  if (result.ok) throw new Error('expected an error result, got ok');
  return result.error;
}

describe('createRenderCoreExportChannel', () => {
  it('returns ok with the exact encoded bytes off the heap + an empty (all-faithful) report (PNG)', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7);

    const result = channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(result.ok).toBe(true);
    expect(Array.from(okBytes(result))).toEqual(FAKE_PNG);
    // A fresh copy, not a view onto the (detachable) heap.
    expect(okBytes(result).byteLength).toBe(FAKE_PNG.length);
    // Raster bakes faithfully → an honest, empty report (no per-element loss).
    expect(result.ok && result.report.outcomes).toEqual([]);
    // Interned id + scale + the PNG format code + default quality crossed correctly.
    expect(calls).toEqual([
      { id: 7, scale: 2, format: EXPORT_FORMAT_CODE.png, quality: DEFAULT_JPEG_QUALITY, contentsOnly: 1 },
    ]);
  });

  it('maps the jpg format code and passes an explicit quality', () => {
    const { mod, calls } = mockModule(FAKE_JPG);
    const channel = createRenderCoreExportChannel(mod, () => 3);

    const result = channel.exportNode('node-b', { scale: 1, format: 'jpg', quality: 80 });

    expect(Array.from(okBytes(result))).toEqual(FAKE_JPG);
    expect(calls[0]).toEqual({ id: 3, scale: 1, format: EXPORT_FORMAT_CODE.jpg, quality: 80, contentsOnly: 1 });
  });

  it('passes contentsOnly=false across the wasm ABI', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    createRenderCoreExportChannel(mod, () => 3).exportNode('node-b', {
      scale: 1,
      format: 'png',
      contentsOnly: false,
    });
    expect(calls[0]!.contentsOnly).toBe(0);
  });

  it('rounds a fractional quality to an integer for the u32 FFI', () => {
    const { mod, calls } = mockModule(FAKE_JPG);
    const channel = createRenderCoreExportChannel(mod, () => 1);
    channel.exportNode('n', { scale: 1, format: 'jpg', quality: 82.7 });
    expect(calls[0]!.quality).toBe(83);
  });

  it('fails (never-silent) for an unknown / retired id without calling wasm', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => undefined);
    expect(errorOf(channel.exportNode('gone', { scale: 2, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for a non-positive scale without calling wasm', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7);
    expect(errorOf(channel.exportNode('n', { scale: 0, format: 'png' })).kind).toBe('failed');
    expect(errorOf(channel.exportNode('n', { scale: -1, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails when render-core produced an empty buffer (never-silent)', () => {
    // len 0 → "no export" (unknown id / over-cap / alloc failure on the Rust side).
    const { mod } = mockModule([]);
    const channel = createRenderCoreExportChannel(mod, () => 5);
    expect(errorOf(channel.exportNode('n', { scale: 2, format: 'png' })).kind).toBe('failed');
  });

  it('fails when the pointer is 0', () => {
    const heap = new Uint8Array(64);
    const mod: RenderCoreExportExports = {
      _export_node: () => 0,
      _export_node_len: () => 4,
      _export_node_pdf: () => 0,
      _export_node_pdf_len: () => 0,
      HEAPU8: heap,
    };
    const channel = createRenderCoreExportChannel(mod, () => 9);
    expect(errorOf(channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails rather than slicing a node export with an unsafe FFI pointer or length', () => {
    const { mod } = mockModule(FAKE_PNG);
    mod._export_node = () => 1020;
    mod._export_node_len = () => 16;
    expect(errorOf(createRenderCoreExportChannel(mod, () => 1).exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails rather than slicing a region export with an unsafe FFI pointer or length', () => {
    const { mod } = mockModule(FAKE_PNG);
    mod._export_region = () => 1020;
    mod._export_region_len = () => 16;
    const result = createRenderCoreExportChannel(mod, () => 1).exportRegion({
      viewport: { x: 0, y: 0, scale: 1 }, width: 10, height: 10, dpr: 1, background: 0xffffff,
    });
    expect(errorOf(result).kind).toBe('failed');
  });

  it('reads a region length from the region FFI, never from the node export', () => {
    const REGION_PTR = 256;
    const REGION_BYTES = [1, 2, 3, 4, 5, 6];
    const { mod } = mockModule(FAKE_PNG);
    (mod as { HEAPU8: Uint8Array }).HEAPU8.set(REGION_BYTES, REGION_PTR);
    mod._export_region = () => REGION_PTR;
    mod._export_region_len = () => REGION_BYTES.length;
    // A shared buffer would make the region export silently inherit whatever the
    // last node export happened to leave behind.
    mod._export_node_len = () => 1;

    const result = createRenderCoreExportChannel(mod, () => 1).exportRegion({
      viewport: { x: 0, y: 0, scale: 1 }, width: 10, height: 10, dpr: 1, background: 0xffffff,
    });

    expect(result.ok).toBe(true);
    expect(result.ok && [...result.bytes]).toEqual(REGION_BYTES);
  });

  it('reports region export as unavailable when either half of its ABI is missing', () => {
    const options = {
      viewport: { x: 0, y: 0, scale: 1 }, width: 10, height: 10, dpr: 1, background: 0xffffff,
    };
    const withoutBake = mockModule(FAKE_PNG).mod;
    withoutBake._export_region_len = () => 4;
    const withoutLength = mockModule(FAKE_PNG).mod;
    withoutLength._export_region = () => 128;

    for (const mod of [withoutBake, withoutLength]) {
      const error = errorOf(createRenderCoreExportChannel(mod, () => 1).exportRegion(options));
      expect(error.kind).toBe('failed');
      expect('detail' in error && error.detail).toContain('region export is unavailable');
    }
  });

  it('fails (never throws) when _export_node traps', () => {
    // A wasm abort/OOM in the FFI must degrade to a typed failure, not escape as an
    // unhandled rejection (the export op is called as `void runExport(...)`).
    const mod: RenderCoreExportExports = {
      _export_node: () => {
        throw new Error('wasm abort');
      },
      _export_node_len: () => 0,
      _export_node_pdf: () => 0,
      _export_node_pdf_len: () => 0,
      HEAPU8: new Uint8Array(0),
    };
    const channel = createRenderCoreExportChannel(mod, () => 5);
    expect(errorOf(channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  describe('pdf', () => {
    it('routes a pdf request to the PDF FFI (id + contentsOnly) and returns ok bytes + empty report', () => {
      const { mod, calls, pdfCalls } = mockModule(FAKE_PNG, FAKE_PDF);
      const channel = createRenderCoreExportChannel(mod, () => 7);

      const result = channel.exportNode('node-a', { scale: 1, format: 'pdf' });

      expect(result.ok).toBe(true);
      expect(Array.from(okBytes(result))).toEqual(FAKE_PDF);
      expect(result.ok && result.report.outcomes).toEqual([]);
      // The PDF FFI took only (id, contentsOnly) — NOT the raster export.
      expect(pdfCalls).toEqual([{ id: 7, contentsOnly: 1 }]);
      expect(calls).toEqual([]);
    });

    it('passes contentsOnly=false across the PDF ABI', () => {
      const { mod, pdfCalls } = mockModule(FAKE_PNG, FAKE_PDF);
      createRenderCoreExportChannel(mod, () => 3).exportNode('n', {
        scale: 1,
        format: 'pdf',
        contentsOnly: false,
      });
      expect(pdfCalls[0]!.contentsOnly).toBe(0);
    });

    it('fails (never-silent) when the PDF FFI produced an empty buffer', () => {
      // len 0 → the emitter returned a hard PdfExportError (unknown / hidden / degenerate).
      const { mod } = mockModule(FAKE_PNG, []);
      const channel = createRenderCoreExportChannel(mod, () => 5);
      expect(errorOf(channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
    });

    it('fails (never-silent) for an unknown id without calling the PDF FFI', () => {
      const { mod, pdfCalls } = mockModule(FAKE_PNG, FAKE_PDF);
      const channel = createRenderCoreExportChannel(mod, () => undefined);
      expect(errorOf(channel.exportNode('gone', { scale: 1, format: 'pdf' })).kind).toBe('failed');
      expect(pdfCalls).toEqual([]);
    });

    it('fails (never throws) when the PDF FFI traps', () => {
      const mod: RenderCoreExportExports = {
        _export_node: () => 0,
        _export_node_len: () => 0,
        _export_node_pdf: () => {
          throw new Error('wasm abort');
        },
        _export_node_pdf_len: () => 0,
        HEAPU8: new Uint8Array(0),
      };
      const channel = createRenderCoreExportChannel(mod, () => 5);
      expect(errorOf(channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
    });
  });

  describe('resource ceilings', () => {
    it('rejects an over-pixel-budget export as resource-limit(pixels) WITHOUT calling wasm', () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7);
      // device px = (100·2)·(40·2) = 16000 > 10000 → pixel ceiling BEFORE allocation.
      const error = errorOf(
        channel.exportNode('n', {
          scale: 2,
          format: 'png',
          bounds: { width: 100, height: 40 },
          limits: { maxPixels: 10_000 },
        }),
      );
      expect(error).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
      // The whole point: the ceiling is checked BEFORE any allocation.
      expect(calls).toEqual([]);
    });

    it('allows an export within the pixel budget (calls wasm)', () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7);
      const result = channel.exportNode('n', {
        scale: 2,
        format: 'png',
        bounds: { width: 100, height: 40 },
        limits: { maxPixels: 20_000 },
      });
      expect(result.ok).toBe(true);
      expect(calls).toHaveLength(1);
    });

    it('rejects an over-byte-budget encoded output as resource-limit(bytes) (post-bake)', () => {
      const { mod } = mockModule(FAKE_PNG); // 11 bytes
      const channel = createRenderCoreExportChannel(mod, () => 7);
      const error = errorOf(
        channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 4 } }),
      );
      expect(error).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
    });

    it('allows an encoded output within the byte budget', () => {
      const { mod } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7);
      const result = channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 100 } });
      expect(result.ok).toBe(true);
    });
  });

  describe('cancellation', () => {
    it('returns cancelled for an already-aborted signal WITHOUT rendering', () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7);
      const controller = new AbortController();
      controller.abort();
      const error = errorOf(
        channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal }),
      );
      expect(error.kind).toBe('cancelled');
      expect(calls).toEqual([]);
    });
  });
});

describe('createStubExportChannel', () => {
  it('always fails (export unavailable), never a silent null', () => {
    const channel = createStubExportChannel();
    expect(errorOf(channel.exportNode('any', { scale: 2, format: 'png' })).kind).toBe('failed');
  });
});

describe('createAsyncRenderCoreExportChannel', () => {
  function mockAsyncHost(payload: number[] | null, pdfPayload: number[] | null = null): {
    host: RenderCoreAsyncExport;
    calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[];
    pdfCalls: { id: number; contentsOnly: boolean }[];
  } {
    const calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[] = [];
    const pdfCalls: { id: number; contentsOnly: boolean }[] = [];
    const host: RenderCoreAsyncExport = {
      exportNode: (id, scale, format, quality, contentsOnly) => {
        calls.push({ id, scale, format, quality, contentsOnly });
        return Promise.resolve(payload ? Uint8Array.from(payload) : null);
      },
      exportNodePdf: (id, contentsOnly) => {
        pdfCalls.push({ id, contentsOnly });
        return Promise.resolve(pdfPayload ? Uint8Array.from(pdfPayload) : null);
      },
      exportRegion: () => Promise.resolve(payload ? Uint8Array.from(payload) : null),
    };
    return { host, calls, pdfCalls };
  }

  /** A host whose reply is controlled by the test — resolve it manually to model an
   *  in-flight IPC round-trip that a signal / timeout can race. */
  function deferredHost(): {
    host: RenderCoreAsyncExport;
    resolve: (bytes: Uint8Array | null) => void;
    calls: number;
  } {
    let resolveFn: (bytes: Uint8Array | null) => void = () => {};
    const pending = new Promise<Uint8Array | null>((resolve) => {
      resolveFn = resolve;
    });
    let calls = 0;
    const host: RenderCoreAsyncExport = {
      exportNode: () => {
        calls += 1;
        return pending;
      },
      exportNodePdf: () => {
        calls += 1;
        return pending;
      },
      exportRegion: () => new Promise<Uint8Array | null>(() => {}),
    };
    return { host, resolve: (bytes) => resolveFn(bytes), get calls() { return calls; } };
  }

  it('resolves the interned id + PNG code + default quality and returns ok bytes + empty report', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);

    const result = await channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(Array.from(okBytes(result))).toEqual(FAKE_PNG);
    expect(result.ok && result.report.outcomes).toEqual([]);
    expect(calls).toEqual([
      { id: 7, scale: 2, format: EXPORT_FORMAT_CODE.png, quality: DEFAULT_JPEG_QUALITY, contentsOnly: true },
    ]);
  });

  it('maps the jpg format code and passes an explicit quality', async () => {
    const { host, calls } = mockAsyncHost(FAKE_JPG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 3);

    await channel.exportNode('node-b', { scale: 1, format: 'jpg', quality: 80 });

    expect(calls[0]).toEqual({ id: 3, scale: 1, format: EXPORT_FORMAT_CODE.jpg, quality: 80, contentsOnly: true });
  });

  it('passes contentsOnly=false across the native async seam', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    await createAsyncRenderCoreExportChannel(host, () => 3).exportNode('node-b', {
      scale: 1,
      format: 'png',
      contentsOnly: false,
    });
    expect(calls[0]!.contentsOnly).toBe(false);
  });

  it('routes a pdf request to the native exportNodePdf (id + contentsOnly), returns ok bytes + empty report', async () => {
    const { host, calls, pdfCalls } = mockAsyncHost(FAKE_PNG, FAKE_PDF);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);

    const result = await channel.exportNode('node-a', { scale: 1, format: 'pdf' });

    expect(Array.from(okBytes(result))).toEqual(FAKE_PDF);
    expect(result.ok && result.report.outcomes).toEqual([]);
    expect(pdfCalls).toEqual([{ id: 7, contentsOnly: true }]);
    // The raster IPC was NOT taken for a pdf request.
    expect(calls).toEqual([]);
  });

  it('passes contentsOnly=false to the native PDF seam', async () => {
    const { host, pdfCalls } = mockAsyncHost(FAKE_PNG, FAKE_PDF);
    await createAsyncRenderCoreExportChannel(host, () => 3).exportNode('n', {
      scale: 1,
      format: 'pdf',
      contentsOnly: false,
    });
    expect(pdfCalls[0]!.contentsOnly).toBe(false);
  });

  it('pdf fails for an empty buffer from the native host (never-silent)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG, null); // pdf reply is null
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
  });

  it('fails for an un-interned id WITHOUT calling the host (never-silent)', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => undefined);

    expect(errorOf(await channel.exportNode('gone', { scale: 2, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for a non-positive scale without calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);

    expect(errorOf(await channel.exportNode('n', { scale: 0, format: 'png' })).kind).toBe('failed');
    expect(errorOf(await channel.exportNode('n', { scale: -1, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for an empty buffer from the host', async () => {
    const { host } = mockAsyncHost([]);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails (NEVER throws) when the host rejects — a dead native host', async () => {
    const host: RenderCoreAsyncExport = {
      exportNode: () => Promise.reject(new Error('host dead')),
      exportNodePdf: () => Promise.reject(new Error('host dead')),
      exportRegion: () => Promise.reject(new Error('host dead')),
    };
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    const result = await channel.exportNode('n', { scale: 1, format: 'png' });
    expect(errorOf(result).kind).toBe('failed');
  });

  it('discards the export (fails) when the interned id changed during the round-trip (page-switch race)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG);
    // idResolver returns 7 pre-await, then 9 on the post-await re-check — a page
    // switch re-interned the node mid-IPC-round-trip, so the bytes (which may
    // belong to a different node in the new mirror) are discarded.
    let seen = 0;
    const idResolver = () => (seen++ === 0 ? 7 : 9);
    const channel = createAsyncRenderCoreExportChannel(host, idResolver);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('rejects an over-pixel-budget export as resource-limit(pixels) WITHOUT calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', {
        scale: 2,
        format: 'png',
        bounds: { width: 100, height: 40 },
        limits: { maxPixels: 10_000 },
      }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
    expect(calls).toEqual([]);
  });

  it('returns cancelled for an already-aborted signal WITHOUT calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const controller = new AbortController();
    controller.abort();
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal }),
    );
    expect(error.kind).toBe('cancelled');
    expect(calls).toEqual([]);
  });

  it('resolves cancelled when the signal fires WHILE the host round-trip is in flight', async () => {
    const { host } = deferredHost(); // never resolves on its own
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const controller = new AbortController();
    const pending = channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal });
    // Abort mid-flight: the race with the (still-pending) host reply resolves cancelled.
    controller.abort();
    const error = errorOf(await pending);
    expect(error.kind).toBe('cancelled');
  });

  it('resolves resource-limit(time) when maxMs elapses before the host replies', async () => {
    const { host } = deferredHost(); // never resolves → the timeout wins the race
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxMs: 5 } }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'time' });
  });

  it('over-byte-budget encoded output resolves resource-limit(bytes)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG); // 11 bytes
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 4 } }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
  });
});
