/**
 * The native shell's text-sizing authority, and the one property that keeps it
 * honest: font bytes reach BOTH render-cores from a single call.
 *
 * Native runs two instances of render-core — Metal paints, an in-webview wasm
 * module measures — and they agree only while they hold the same faces. Rust
 * pins the measurement itself (`render-core/tests/text_layout_metrics.rs` holds
 * the surfaceless store byte-for-byte against the live Metal host); what is left
 * to prove on this side is the plumbing: that the fan-out happens at the host's
 * ONE font entry point, that a push arriving before the module loads is not
 * dropped, and that a measurement is never faked while there is no authority.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createNativeTextMeasurementCore,
  type RenderCoreTextMeasurementExports,
} from '../../src/host/render-core/textMeasurementCore';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

interface RegisteredFace {
  familyId: number;
  faceId: number;
  bytes: number[];
  weight: number;
  style: number;
  flags: number;
}

/**
 * A stand-in for the emscripten module: a real linear heap and a bump
 * allocator, so the wasm calling convention the core relies on — copy in at a
 * malloc'd pointer, read the result back out of the same heap — is exercised
 * rather than mocked away.
 */
function fakeModule(record: Uint8Array | null = new Uint8Array(48).fill(3)) {
  const heap = new Uint8Array(64 * 1024);
  let next = 64;
  const faces: RegisteredFace[] = [];
  const measured: Array<{
    document: number[];
    boxW: number;
    boxH: number;
    revision: number;
  }> = [];
  let resultPtr = 0;
  let resultLen = 0;

  const exports: RenderCoreTextMeasurementExports = {
    _malloc: (n) => {
      const ptr = next;
      next += Math.max(n, 1);
      return ptr;
    },
    _free: () => {},
    get HEAPU8() {
      return heap;
    },
    _measure_register_font: (familyId, faceId, ptr, len, weight, style, flags) => {
      faces.push({
        familyId,
        faceId,
        bytes: [...heap.subarray(ptr, ptr + len)],
        weight,
        style,
        flags,
      });
    },
    _measure_text_layout_metrics: (ptr, len, boxW, boxH, revision) => {
      measured.push({
        document: [...heap.subarray(ptr, ptr + len)],
        boxW,
        boxH,
        revision,
      });
      if (record === null) {
        resultPtr = 0;
        resultLen = 0;
        return 0;
      }
      resultPtr = 32;
      resultLen = record.byteLength;
      heap.set(record, resultPtr);
      return resultPtr;
    },
    _measure_text_layout_metrics_len: () => resultLen,
    _measure_text_layout_snapshot: (ptr, len, boxW, boxH, revision) => {
      measured.push({
        document: [...heap.subarray(ptr, ptr + len)],
        boxW,
        boxH,
        revision,
      });
      if (record === null) {
        resultPtr = 0;
        resultLen = 0;
        return 0;
      }
      resultPtr = 32;
      resultLen = record.byteLength;
      heap.set(record, resultPtr);
      return resultPtr;
    },
    _measure_text_layout_snapshot_len: () => resultLen,
  };
  return { exports, faces, measured, resultPtrOf: () => resultPtr };
}

describe('the native text measurement core', () => {
  it('registers a face pushed before the module loaded, once the module arrives', async () => {
    const module = fakeModule();
    let resolveModule: (value: RenderCoreTextMeasurementExports) => void = () => {};
    const core = createNativeTextMeasurementCore(
      () =>
        new Promise<RenderCoreTextMeasurementExports>((resolve) => {
          resolveModule = resolve;
        }),
    );

    core.registerFont(7, 7, new Uint8Array([1, 2, 3]), {
      weight: 400,
      italic: false,
    });
    expect(module.faces, 'nothing can be registered yet').toEqual([]);

    resolveModule(module.exports);
    await core.whenReady();

    expect(module.faces).toEqual([
      {
        familyId: 7,
        faceId: 7,
        bytes: [1, 2, 3],
        weight: 400,
        style: 0,
        flags: 0,
      },
    ]);
  });

  it('replays buffered faces in arrival order, because a re-registration replaces', async () => {
    const module = fakeModule();
    const core = createNativeTextMeasurementCore(async () => module.exports);

    // Same key twice: the LAST push is the live face, so a replay that reordered
    // them would leave the measurement store holding superseded bytes.
    core.registerFont(1, 1, new Uint8Array([10]), { weight: 400, italic: false });
    core.registerFont(2, 2, new Uint8Array([20]), { weight: 700, italic: true });
    core.registerFont(1, 1, new Uint8Array([11]), { weight: 400, italic: false });
    await core.whenReady();

    expect(module.faces.map((face) => face.bytes)).toEqual([[10], [20], [11]]);
    // The italic bit and the weight ride along untranslated.
    expect(module.faces[1]).toMatchObject({ weight: 700, style: 1 });
  });

  it('packs the fallback and emoji flags the way the Rust decoder reads them', async () => {
    const module = fakeModule();
    const core = createNativeTextMeasurementCore(async () => module.exports);
    await core.whenReady();

    core.registerFont(3, 3, new Uint8Array([1]), {
      weight: 400,
      italic: false,
      isFallback: true,
    });
    core.registerFont(4, 4, new Uint8Array([1]), {
      weight: 400,
      italic: false,
      isEmoji: true,
    });

    // bit 0 fallback, bit 1 emoji — `FontFlags::from_bits` in render-core.
    expect(module.faces.map((face) => face.flags)).toEqual([0b01, 0b10]);
  });

  it('reports no measurement rather than an empty one before the module loads', () => {
    const core = createNativeTextMeasurementCore(
      () => new Promise<RenderCoreTextMeasurementExports>(() => {}),
    );

    // `null` is what the channel turns into `TextLayoutMetricsError`, which
    // Scene Geometry turns into "leave this box alone". A zero-length record
    // would instead decode as a real measurement of nothing.
    expect(core.textLayoutMetrics(new Uint8Array([1, 2]), 0, 0, 1)).toBeNull();
  });

  it('carries the document in and the record out across the wasm heap', async () => {
    const record = new Uint8Array(48).map((_, index) => index);
    const module = fakeModule(record);
    const core = createNativeTextMeasurementCore(async () => module.exports);
    await core.whenReady();

    const result = core.textLayoutMetrics(
      new Uint8Array([9, 8, 7]),
      120,
      Number.MAX_VALUE,
      42,
    );

    expect(module.measured).toEqual([
      { document: [9, 8, 7], boxW: 120, boxH: Number.MAX_VALUE, revision: 42 },
    ]);
    expect(result).toEqual(record);
    // A COPY, not a view onto the live heap: the static result buffer is
    // overwritten by the next measurement and the heap can be replaced whole.
    expect(result?.buffer).not.toBe(module.exports.HEAPU8.buffer);
  });

  it('carries an occurrence payload through the canonical snapshot export', async () => {
    const snapshot = new Uint8Array([4, 23, 0, 0, 0]);
    const module = fakeModule(snapshot);
    const core = createNativeTextMeasurementCore(async () => module.exports);
    await core.whenReady();

    const result = core.textLayoutSnapshot(
      new Uint8Array([6, 5, 4]),
      72,
      48,
      23,
    );

    expect(module.measured).toEqual([
      { document: [6, 5, 4], boxW: 72, boxH: 48, revision: 23 },
    ]);
    expect(result).toEqual(snapshot);
    expect(result?.buffer).not.toBe(module.exports.HEAPU8.buffer);
  });

  it('reports no measurement when the payload could not be decoded', async () => {
    const module = fakeModule(null);
    const core = createNativeTextMeasurementCore(async () => module.exports);
    await core.whenReady();

    expect(
      core.textLayoutMetrics(new Uint8Array([1]), 0, 0, 1),
      'a rejected payload is never a zero-sized box',
    ).toBeNull();
  });

  it('goes inert on teardown', async () => {
    const module = fakeModule();
    const core = createNativeTextMeasurementCore(async () => module.exports);
    await core.whenReady();
    core.teardown();

    core.registerFont(1, 1, new Uint8Array([1]), { weight: 400, italic: false });
    expect(module.faces).toEqual([]);
    expect(core.textLayoutMetrics(new Uint8Array([1]), 0, 0, 1)).toBeNull();
  });

  it('surfaces a failed load through whenReady so the mount can go fatal', async () => {
    const core = createNativeTextMeasurementCore(() =>
      Promise.reject(new Error('no wasm')),
    );
    await expect(core.whenReady()).rejects.toThrow('no wasm');
  });

  /**
   * A load that HANGS is the failure a rejection test cannot reach, and the one
   * that matters more. `whenReady` gates the native engine's start, so an
   * unbounded wait leaves the editor with no canvas, no message, and — for any
   * text node created afterwards — no box. That is the 0 × 0 defect again,
   * arriving silently by a different route. It must fail loudly instead.
   */
  it('fails the boot when the module never arrives, rather than hanging', async () => {
    const core = createNativeTextMeasurementCore(
      () => new Promise<never>(() => {}),
      10,
    );
    await expect(core.whenReady()).rejects.toThrow(/did not load within 10ms/);
    // The message must be ACTIONABLE: it is the only output a wedged boot
    // produces, so "something went wrong" would strand whoever hits it.
    await expect(core.whenReady()).rejects.toThrow(/prepare:wasm/);
  });

  it('does not time out a load that arrives inside the bound', async () => {
    const module = fakeModule();
    const core = createNativeTextMeasurementCore(
      () =>
        new Promise<RenderCoreTextMeasurementExports>((resolve) =>
          setTimeout(() => resolve(module.exports), 5),
        ),
      5_000,
    );
    await expect(core.whenReady()).resolves.toBeUndefined();
    // …and the pending timer does not keep the run alive afterwards.
    core.registerFont(1, 1, new Uint8Array([1]), { weight: 400, italic: false });
    expect(module.faces).toHaveLength(1);
  });
});

describe('the native host font seam', () => {
  /**
   * THE structural claim. `registerFont` is the only place font bytes enter the
   * native host — the renderer's `fontPushChannel` is the only caller of
   * `core.registerFont` anywhere in that package — so a face reaching the paint
   * transport but not the measurement core, or the reverse, is impossible
   * without changing this one method. A face resident in one core and absent
   * from the other would measure text against a fallback and paint it with the
   * real typeface, silently, and the box would be wrong by the difference.
   */
  it('feeds the Metal transport and the measurement core from one call', async () => {
    const module = fakeModule();
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const textMeasurement = createNativeTextMeasurementCore(
      async () => module.exports,
    );
    const host = createTauriRenderCoreHost({ invoke, textMeasurement });
    await textMeasurement.whenReady();

    host.registerFont(5, 6, new Uint8Array([4, 5, 6]), {
      weight: 700,
      italic: true,
      isFallback: true,
    });
    await flush();

    // …to Metal, over IPC.
    const pushed = invoke.mock.calls.filter((call) => call[0] === 'register_font');
    expect(pushed, 'the paint transport is fed').toHaveLength(1);
    const body = pushed[0]![1] as Uint8Array;
    const header = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect([0, 1, 2, 3, 4].map((i) => header.getUint32(i * 4, true))).toEqual([
      5, 6, 700, 1, 0b01,
    ]);

    // …and to the in-webview measurement core, from the SAME call.
    expect(module.faces, 'the measurement core is fed').toEqual([
      {
        familyId: 5,
        faceId: 6,
        bytes: [4, 5, 6],
        weight: 700,
        style: 1,
        flags: 0b01,
      },
    ]);
  });

  it('measures through the in-webview core and never through the read cache', async () => {
    const record = new Uint8Array(48).fill(7);
    const module = fakeModule(record);
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const textMeasurement = createNativeTextMeasurementCore(
      async () => module.exports,
    );
    const host = createTauriRenderCoreHost({ invoke, textMeasurement });
    await textMeasurement.whenReady();

    expect(host.textLayoutMetrics?.(new Uint8Array([1, 2]), 0, 0, 5)).toEqual(
      record,
    );
    // The measurement is answered IN this call. Routing it through the async
    // warmed cache the other text reads use would reacquire exactly the
    // one-frame lag this channel exists to remove.
    expect(
      invoke.mock.calls.map((call) => call[0]),
      'no IPC is issued to measure',
    ).toEqual([]);
  });

  it('still feeds the measurement core after the paint transport has died', async () => {
    const module = fakeModule();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc gone'));
    const textMeasurement = createNativeTextMeasurementCore(
      async () => module.exports,
    );
    const host = createTauriRenderCoreHost({
      invoke,
      textMeasurement,
      onHostDead: () => {},
    });
    await textMeasurement.whenReady();

    host.registerFont(1, 1, new Uint8Array([1]), { weight: 400, italic: false });
    await flush();
    host.registerFont(2, 2, new Uint8Array([2]), { weight: 400, italic: false });
    await flush();

    // A dead paint transport is no reason to stop being able to size text.
    expect(module.faces.map((face) => face.familyId)).toEqual([1, 2]);
  });
});
