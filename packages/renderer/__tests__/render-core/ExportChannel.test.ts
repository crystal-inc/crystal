import { describe, it, expect } from 'vitest';
import {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  createStubExportChannel,
  EXPORT_FORMAT_CODE,
  DEFAULT_JPEG_QUALITY,
  type RenderCoreExportExports,
  type RenderCoreAsyncExport,
} from '../../src/render-core/ExportChannel';

/**
 * Mock the `_export_node` exports + a heap. The mock writes a known byte sequence
 * at a fixed pointer and reports its length, mirroring the wasm static-buffer
 * convention; `exportNode` must read exactly those bytes off the heap. This is the
 * load-bearing test: it pins the TS binding to the Rust byte contract (the same
 * shape as `readback.test.ts`'s `samplePixel` mock).
 */
function mockModule(payload: number[]): {
  mod: RenderCoreExportExports;
  calls: { id: number; scale: number; format: number; quality: number; contentsOnly: number }[];
} {
  const PTR = 128;
  const heap = new Uint8Array(1024);
  heap.set(payload, PTR);
  const calls: { id: number; scale: number; format: number; quality: number; contentsOnly: number }[] = [];
  const wasmExports = {
    _export_node: (
      id: number,
      scale: number,
      format: number,
      quality: number,
      contentsOnly: number,
    ) => {
      calls.push({ id, scale, format, quality, contentsOnly });
      return PTR;
    },
    _export_node_len: () => payload.length,
    _export_node_bounds_x: () => -18.25,
    _export_node_bounds_y: () => 4.5,
    _export_node_bounds_w: () => 93.75,
    _export_node_bounds_h: () => 51.125,
    HEAPU8: heap,
  };
  const mod: RenderCoreExportExports = wasmExports;
  return { mod, calls };
}

// A minimal, valid-looking PNG magic + a few bytes — the channel is format-opaque
// (the bytes are whatever Rust encoded), so any distinctive sequence pins the copy.
const FAKE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03];
const FAKE_JPG = [0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb];

describe('createRenderCoreExportChannel', () => {
  it('returns owned bytes and exact effect-aware bounds from one export call', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7);

    const exported = channel.exportNodeWithBounds('effect-node', {
      scale: 2,
      format: 'png',
      contentsOnly: false,
    });

    expect(exported).toEqual({
      bytes: Uint8Array.from(FAKE_PNG),
      worldBounds: { x: -18.25, y: 4.5, width: 93.75, height: 51.125 },
    });
    mod.HEAPU8.fill(0);
    expect(Array.from(exported!.bytes)).toEqual(FAKE_PNG);
    expect(calls).toEqual([{
      id: 7,
      scale: 2,
      format: EXPORT_FORMAT_CODE.png,
      quality: DEFAULT_JPEG_QUALITY,
      contentsOnly: 0,
    }]);
  });

  it('copies the exact encoded bytes off the heap (PNG)', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7);

    const bytes = channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(bytes).not.toBeNull();
    expect(Array.from(bytes!)).toEqual(FAKE_PNG);
    // A fresh copy, not a view onto the (detachable) heap.
    expect(bytes!.byteLength).toBe(FAKE_PNG.length);
    // Interned id + scale + the PNG format code + default quality crossed correctly.
    expect(calls).toEqual([
      { id: 7, scale: 2, format: EXPORT_FORMAT_CODE.png, quality: DEFAULT_JPEG_QUALITY, contentsOnly: 1 },
    ]);
  });

  it('maps the jpg format code and passes an explicit quality', () => {
    const { mod, calls } = mockModule(FAKE_JPG);
    const channel = createRenderCoreExportChannel(mod, () => 3);

    const bytes = channel.exportNode('node-b', { scale: 1, format: 'jpg', quality: 80 });

    expect(Array.from(bytes!)).toEqual(FAKE_JPG);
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

  it('returns null for an unknown / retired id without calling wasm', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => undefined);
    expect(channel.exportNode('gone', { scale: 2, format: 'png' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('returns null for a non-positive scale without calling wasm', () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7);
    expect(channel.exportNode('n', { scale: 0, format: 'png' })).toBeNull();
    expect(channel.exportNode('n', { scale: -1, format: 'png' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('returns null when render-core produced an empty buffer (never-silent)', () => {
    // len 0 → "no export" (unknown id / over-cap / alloc failure on the Rust side).
    const { mod } = mockModule([]);
    const channel = createRenderCoreExportChannel(mod, () => 5);
    expect(channel.exportNode('n', { scale: 2, format: 'png' })).toBeNull();
  });

  it('returns null when the pointer is 0', () => {
    const heap = new Uint8Array(64);
    const mod: RenderCoreExportExports = {
      _export_node: () => 0,
      _export_node_len: () => 4,
      _export_node_bounds_x: () => 0,
      _export_node_bounds_y: () => 0,
      _export_node_bounds_w: () => 4,
      _export_node_bounds_h: () => 4,
      HEAPU8: heap,
    };
    const channel = createRenderCoreExportChannel(mod, () => 9);
    expect(channel.exportNode('n', { scale: 1, format: 'png' })).toBeNull();
  });

  it('returns null (never throws) when _export_node traps', () => {
    // A wasm abort/OOM in the FFI must degrade to "unavailable", not escape as an
    // unhandled rejection (the export op is called as `void runExport(...)`).
    const mod: RenderCoreExportExports = {
      _export_node: () => {
        throw new Error('wasm abort');
      },
      _export_node_len: () => 0,
      _export_node_bounds_x: () => 0,
      _export_node_bounds_y: () => 0,
      _export_node_bounds_w: () => 0,
      _export_node_bounds_h: () => 0,
      HEAPU8: new Uint8Array(0),
    };
    const channel = createRenderCoreExportChannel(mod, () => 5);
    expect(channel.exportNode('n', { scale: 1, format: 'png' })).toBeNull();
  });
});

describe('createStubExportChannel', () => {
  it('always returns null (export unavailable)', () => {
    const channel = createStubExportChannel();
    expect(channel.exportNode('any', { scale: 2, format: 'png' })).toBeNull();
  });
});

describe('createAsyncRenderCoreExportChannel', () => {
  function mockAsyncHost(payload: number[] | null): {
    host: RenderCoreAsyncExport;
    calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[];
  } {
    const calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[] = [];
    const host: RenderCoreAsyncExport = {
      exportNode: (id, scale, format, quality, contentsOnly) => {
        calls.push({ id, scale, format, quality, contentsOnly });
        return Promise.resolve(payload ? Uint8Array.from(payload) : null);
      },
    };
    return { host, calls };
  }

  it('resolves the interned id + PNG code + default quality and returns the bytes', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);

    const bytes = await channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(bytes && Array.from(bytes)).toEqual(FAKE_PNG);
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

  it('returns null for an un-interned id WITHOUT calling the host (never-silent)', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => undefined);

    expect(await channel.exportNode('gone', { scale: 2, format: 'png' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('returns null for a non-positive scale without calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);

    expect(await channel.exportNode('n', { scale: 0, format: 'png' })).toBeNull();
    expect(await channel.exportNode('n', { scale: -1, format: 'png' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('returns null for an empty buffer from the host', async () => {
    const { host } = mockAsyncHost([]);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    expect(await channel.exportNode('n', { scale: 1, format: 'png' })).toBeNull();
  });

  it('returns null (NEVER throws) when the host rejects — a dead native host', async () => {
    const host: RenderCoreAsyncExport = {
      exportNode: () => Promise.reject(new Error('host dead')),
    };
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    await expect(channel.exportNode('n', { scale: 1, format: 'png' })).resolves.toBeNull();
  });

  it('discards the export when the interned id changed during the round-trip (page-switch race)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG);
    // idResolver returns 7 pre-await, then 9 on the post-await re-check — a page
    // switch re-interned the node mid-IPC-round-trip, so the bytes (which may
    // belong to a different node in the new mirror) are discarded.
    let seen = 0;
    const idResolver = () => (seen++ === 0 ? 7 : 9);
    const channel = createAsyncRenderCoreExportChannel(host, idResolver);
    expect(await channel.exportNode('n', { scale: 1, format: 'png' })).toBeNull();
  });
});
