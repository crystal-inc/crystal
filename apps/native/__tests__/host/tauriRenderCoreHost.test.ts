import { describe, it, expect, vi } from 'vitest';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';

/** Let all pending microtasks + a macrotask settle (fire-and-forget + refresh chains). */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function make(invoke: TauriInvoke, onHostDead?: (reason: string) => void) {
  return createTauriRenderCoreHost({ invoke, onHostDead });
}

function makeWithReadiness(
  invoke: TauriInvoke,
  onReady: () => void,
  onHostDead?: (reason: string) => void,
) {
  return createTauriRenderCoreHost({ invoke, onHostDead, onReady });
}

describe('createTauriRenderCoreHost — void fire-and-forget + dead latch', () => {
  it('calls invoke synchronously for void methods and returns void', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    const ret = host.setViewport(1, 2, 3, 4, 5, 6);
    expect(ret).toBeUndefined();
    // Called SYNCHRONOUSLY (before any await), fire-and-forget.
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('set_viewport', { x: 1, y: 2, scale: 3, w: 4, h: 5, dpr: 6 });
  });

  it('delays later RenderHost commands until a slow first command settles', async () => {
    let releaseFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => { releaseFirst = resolve; });
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      reached.push(cmd);
      return cmd === 'apply_deltas' ? first : Promise.resolve(undefined);
    });
    const host = make(invoke);
    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    host.setViewport(1, 2, 3, 4, 5, 6);
    host.setChrome(new Uint8Array([2]));
    host.setBackground(1, 2, 0);

    expect(reached).toEqual(['apply_deltas']);
    releaseFirst(0);
    await delta;
    await flush();
    expect(reached).toEqual(['apply_deltas', 'set_viewport', 'set_chrome', 'set_background']);
  });

  it('latches dead ONCE on the first void rejection, then no-ops all subsequent calls', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc down'));
    const host = make(invoke, onHostDead);

    host.setBackground(0x111111, 0x222222, 1);
    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1);
    expect(onHostDead).toHaveBeenCalledWith(expect.stringContaining('set_background'));

    invoke.mockClear();
    host.setViewport(1, 2, 3, 4, 5, 6);
    host.cleanModifiers();
    host.setModifier(1, 2, 3);
    expect(invoke).not.toHaveBeenCalled(); // dead → no-op

    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1); // never fires twice
  });
});

describe('createTauriRenderCoreHost — binary payloads', () => {
  it('applyDeltas passes the buffer as a raw Uint8Array body', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);
    host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
    expect(invoke).toHaveBeenCalledTimes(1);
    const [cmd, body] = invoke.mock.calls[0]!;
    expect(cmd).toBe('apply_deltas');
    expect(body).toBeInstanceOf(Uint8Array);
    expect(Array.from(body as Uint8Array)).toEqual([1, 2, 3]);
  });

  it('setChrome sends the raw bytes as the body', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.setChrome(new Uint8Array([5, 6]));
    const [cmd, body] = invoke.mock.calls[0]!;
    expect(cmd).toBe('set_chrome');
    expect(Array.from(body as Uint8Array)).toEqual([5, 6]);
  });

  it('registerFont prefixes a 16-byte LE header [id, weight, style, flags]', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerFont(7, new Uint8Array([9, 9]), {
      weight: 700,
      italic: true,
      isFallback: true,
      isEmoji: false,
    });
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(7); // id
    expect(dv.getUint32(4, true)).toBe(700); // weight
    expect(dv.getUint32(8, true)).toBe(1); // style: italic → 1
    expect(dv.getUint32(12, true)).toBe(0b01); // flags: isFallback bit0
    expect(Array.from(body.slice(16))).toEqual([9, 9]); // font bytes after header
  });

  it('registerAsset prefixes a 4-byte LE id header', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerAsset(42, new Uint8Array([7, 8]));
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(42);
    expect(Array.from(body.slice(4))).toEqual([7, 8]);
  });

  it('registerAssetRgba prefixes a 12-byte LE [id, width, height] header', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerAssetRgba!(3, new Uint8Array([1, 2, 3, 4]), 1, 1);
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(3);
    expect(dv.getUint32(4, true)).toBe(1); // width
    expect(dv.getUint32(8, true)).toBe(1); // height
    expect(Array.from(body.slice(12))).toEqual([1, 2, 3, 4]);
  });
});

describe('createTauriRenderCoreHost — applyDeltas i32 mapping', () => {
  it('maps a resolved value through Number()', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(5);
    const host = make(invoke);
    await expect(host.applyDeltas(new Uint8Array().buffer)).resolves.toBe(5);
  });

  it('reject → latches dead + resolves -100, and stays bounded (0 after, no re-arm)', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('boom'));
    const host = make(invoke, onHostDead);

    await expect(host.applyDeltas(new Uint8Array().buffer)).resolves.toBe(-100);
    expect(onHostDead).toHaveBeenCalledTimes(1);

    // Carry-forward: once dead, applyDeltas resolves 0 (no-op success) so the
    // engine's late-error recovery does NOT re-arm bulk every frame.
    invoke.mockClear();
    // Dead path may return a sync number OR a promise — await normalizes both.
    expect(await host.applyDeltas(new Uint8Array().buffer)).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('createTauriRenderCoreHost — acknowledged readiness', () => {
  it('stays unready until the first non-negative applyDeltas acknowledgement', async () => {
    let resolveApply!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(() => new Promise((resolve) => {
      resolveApply = resolve;
    }));
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    const apply = host.applyDeltas(new Uint8Array([1]).buffer);
    expect(onReady).not.toHaveBeenCalled();

    resolveApply(0);
    await apply;

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('fires readiness exactly once across later successful delta acknowledgements', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    await host.applyDeltas(new Uint8Array([1]).buffer);
    await host.applyDeltas(new Uint8Array([2]).buffer);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('does not fire readiness for a negative status or rejected IPC', async () => {
    const onReadyForNegative = vi.fn();
    const negativeHost = makeWithReadiness(
      vi.fn<TauriInvoke>().mockResolvedValue(-2),
      onReadyForNegative,
    );
    await negativeHost.applyDeltas(new Uint8Array().buffer);
    expect(onReadyForNegative).not.toHaveBeenCalled();

    const onReadyForRejection = vi.fn();
    const rejectedHost = makeWithReadiness(
      vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc down')),
      onReadyForRejection,
    );
    await rejectedHost.applyDeltas(new Uint8Array().buffer);
    expect(onReadyForRejection).not.toHaveBeenCalled();
  });

  it('drops a successful acknowledgement that resolves after teardown', async () => {
    let resolveApply!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(() => new Promise((resolve) => {
      resolveApply = resolve;
    }));
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    const apply = host.applyDeltas(new Uint8Array().buffer);
    host.teardown();
    resolveApply(0);
    await apply;

    expect(onReady).not.toHaveBeenCalled();
  });
});

describe('createTauriRenderCoreHost — render / context / resize', () => {
  it('render returns 0 and never invokes (native self-schedules)', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    expect(host.render(123, 16)).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('isContextLost is always false', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    expect(make(invoke).isContextLost()).toBe(false);
  });

  it('resizeSurface fires resize_surface fire-and-forget', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.resizeSurface!(800, 600);
    expect(invoke).toHaveBeenCalledWith('resize_surface', { width: 800, height: 600 });
  });
});

describe('createTauriRenderCoreHost — read-back cache + background refresh', () => {
  it('textExtents miss → null + fires ONE background refresh', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue([120, 40]);
    const host = make(invoke);
    expect(host.textExtents(1)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('text_extents', { id: 1 });
  });

  it('textExtents warms to the cached value after the refresh resolves', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue([120, 40]);
    const host = make(invoke);
    host.textExtents(1); // prime
    await flush();
    expect(host.textExtents(1)).toEqual({ width: 120, height: 40 });
  });

  it('dedups in-flight reads (two reads, one invoke)', () => {
    let resolveIt: (v: unknown) => void = () => {};
    const invoke = vi.fn<TauriInvoke>(() => new Promise((res) => (resolveIt = res)));
    const host = make(invoke);
    host.textExtents(9);
    host.textExtents(9);
    expect(invoke).toHaveBeenCalledTimes(1);
    resolveIt([1, 1]);
  });

  it('layoutSnapshot caches an ArrayBuffer result as a Uint8Array', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    const host = make(invoke);
    expect(host.layoutSnapshot(2)).toBeNull();
    await flush();
    const snap = host.layoutSnapshot(2);
    expect(snap).toBeInstanceOf(Uint8Array);
    expect(Array.from(snap!)).toEqual([1, 2, 3]);
  });

  it('applyDeltas invalidates the TEXT read caches but RETAINS frame metrics', async () => {
    const metricsBuf = new ArrayBuffer(308);
    new DataView(metricsBuf).setUint32(4, 9, true); // tilesPainted @ offset 4
    const invoke = vi.fn<TauriInvoke>((cmd) =>
      Promise.resolve(cmd === 'read_frame_metrics' ? metricsBuf : [120, 40]),
    );
    const host = make(invoke);
    host.textExtents(1);
    host.readFrameMetrics!(); // prime both text + metrics caches
    await flush();
    expect(host.textExtents(1)).toEqual({ width: 120, height: 40 });
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);

    invoke.mockClear();
    await host.applyDeltas(new Uint8Array().buffer);
    // Text cache cleared → next read is a miss (null) that re-fetches.
    expect(host.textExtents(1)).toBeNull();
    await flush();
    expect(invoke).toHaveBeenCalledWith('text_extents', { id: 1 });
    // Metrics change per RENDER not per delta — the snapshot SURVIVES the
    // invalidation (still 9, not the zero-singleton) so the HUD keeps reading it.
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);
  });

  it('readFrameMetrics returns a zero snapshot on miss, then the parsed snapshot', async () => {
    const buf = new ArrayBuffer(308);
    new DataView(buf).setUint32(4, 9, true); // tilesPainted @ offset 4
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(buf);
    const host = make(invoke);
    expect(host.readFrameMetrics!().tilesPainted).toBe(0); // zero snapshot on miss
    expect(invoke).toHaveBeenCalledWith('read_frame_metrics');
    await flush();
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);
  });

  it('readFrameMetrics self-refreshes: every call re-fires and the snapshot advances', async () => {
    let tiles = 1;
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      if (cmd === 'read_frame_metrics') {
        const buf = new ArrayBuffer(308);
        new DataView(buf).setUint32(4, tiles, true);
        return Promise.resolve(buf);
      }
      return Promise.resolve(undefined);
    });
    const host = make(invoke);
    host.readFrameMetrics!(); // fires refresh #1, reads tiles=1
    await flush();

    tiles = 7; // native advances between polls
    // This call returns the still-cached #1 value AND re-fires refresh #2 (tiles=7).
    expect(host.readFrameMetrics!().tilesPainted).toBe(1);
    await flush();
    // Refresh #2 has resolved → the snapshot self-updated to the new value.
    expect(host.readFrameMetrics!().tilesPainted).toBe(7);
  });

  it('readFrameMetrics dedups concurrent in-flight refreshes', () => {
    let resolveIt: (v: unknown) => void = () => {};
    const invoke = vi.fn<TauriInvoke>((cmd) =>
      cmd === 'read_frame_metrics' ? new Promise((res) => (resolveIt = res)) : Promise.resolve(undefined),
    );
    const host = make(invoke);
    host.readFrameMetrics!();
    host.readFrameMetrics!(); // in-flight → deduped, no second invoke
    expect(invoke).toHaveBeenCalledTimes(1);
    resolveIt(new ArrayBuffer(308));
  });

  it('samplePixel parses the 4 sampled bytes to RGBA 0-1', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(new Uint8Array([255, 128, 0, 255]));
    const host = make(invoke);
    const px = await host.samplePixel(3, 4);
    expect(invoke).toHaveBeenCalledWith('sample_pixels', { x: 3, y: 4, w: 1, h: 1 });
    expect(px).not.toBeNull();
    expect(px!.r).toBeCloseTo(1);
    expect(px!.g).toBeCloseTo(128 / 255);
    expect(px!.b).toBeCloseTo(0);
    expect(px!.a).toBeCloseTo(1);
  });
});

describe('createTauriRenderCoreHost — region export', () => {
  it('sends the camera as camelCase args the Rust snake_case params receive', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const host = make(invoke);

    const bytes = await host.asyncRasterExport!.exportRegion(10, 20, 2, 300, 150, 3, 0xff00ff);

    // The Tauri command macro maps these keys onto `viewport_x`, `background_rgb`,
    // …; a rename on either side silently drops the argument, so pin the shape.
    expect(invoke).toHaveBeenCalledWith('export_region', {
      viewportX: 10,
      viewportY: 20,
      scale: 2,
      width: 300,
      height: 150,
      dpr: 3,
      backgroundRgb: 0xff00ff,
    });
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('reports an empty host response as "no export" rather than empty bytes', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(new Uint8Array([]));
    const host = make(invoke);
    await expect(host.asyncRasterExport!.exportRegion(0, 0, 1, 10, 10, 1, 0)).resolves.toBeNull();
  });

  it('resolves null on a rejected export WITHOUT latching the host dead', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('export blew up'));
    const host = make(invoke, onHostDead);

    await expect(host.asyncRasterExport!.exportRegion(0, 0, 1, 10, 10, 1, 0)).resolves.toBeNull();
    await flush();
    // An export is a one-shot user action, not a render fault (mirrors samplePixel).
    expect(onHostDead).not.toHaveBeenCalled();

    invoke.mockResolvedValue(new Uint8Array([7]));
    await expect(host.asyncRasterExport!.exportRegion(0, 0, 1, 10, 10, 1, 0)).resolves.toEqual(
      new Uint8Array([7]),
    );
  });

  it('returns null without invoking once the host is dead', async () => {
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc down'));
    const host = make(invoke);
    host.setBackground(0, 0, 1); // a void rejection latches dead
    await flush();

    invoke.mockClear();
    await expect(host.asyncRasterExport!.exportRegion(0, 0, 1, 10, 10, 1, 0)).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('createTauriRenderCoreHost — teardown', () => {
  it('teardown clears caches + latches dead WITHOUT calling onHostDead', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue([120, 40]);
    const host = make(invoke, onHostDead);
    host.textExtents(1);
    await flush();

    host.teardown();
    expect(onHostDead).not.toHaveBeenCalled();

    invoke.mockClear();
    host.setViewport(1, 2, 3, 4, 5, 6); // dead → no-op
    expect(invoke).not.toHaveBeenCalled();
    expect(host.textExtents(1)).toBeNull(); // caches cleared, no re-fetch when dead
    expect(invoke).not.toHaveBeenCalled();
    expect(await host.applyDeltas(new Uint8Array().buffer)).toBe(0);
  });

  it('does not dispatch queued commands after teardown and settles queued reads', async () => {
    let releaseFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const invoke = vi.fn<TauriInvoke>((command) =>
      command === 'apply_deltas' ? first : Promise.resolve(new Uint8Array([255, 0, 0, 255])),
    );
    const host = make(invoke);

    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    const pixel = host.samplePixel(3, 4);
    host.setViewport(1, 2, 3, 4, 5, 6);

    expect(invoke).toHaveBeenCalledOnce();
    host.teardown();
    releaseFirst(0);

    expect(await delta).toBe(0);
    await expect(pixel).resolves.toBeNull();
    await flush();
    expect(invoke).toHaveBeenCalledOnce();
  });

  it.each([
    {
      name: 'text extents',
      start: (host: ReturnType<typeof make>) => host.textExtents(1),
      result: [120, 40],
      read: (host: ReturnType<typeof make>) => host.textExtents(1),
      empty: null,
    },
    {
      name: 'layout snapshots',
      start: (host: ReturnType<typeof make>) => host.layoutSnapshot(1),
      result: new Uint8Array([1, 2, 3]),
      read: (host: ReturnType<typeof make>) => host.layoutSnapshot(1),
      empty: null,
    },
    {
      name: 'frame metrics',
      start: (host: ReturnType<typeof make>) => host.readFrameMetrics!(),
      result: (() => {
        const bytes = new ArrayBuffer(308);
        new DataView(bytes).setUint32(4, 9, true);
        return bytes;
      })(),
      read: (host: ReturnType<typeof make>) => host.readFrameMetrics!().tilesPainted,
      empty: 0,
    },
  ])('ignores late $name results after teardown', async ({ start, result, read, empty }) => {
    let resolveRead!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(() =>
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );
    const host = make(invoke);

    start(host);
    host.teardown();
    resolveRead(result);
    await flush();

    expect(read(host)).toEqual(empty);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('does not touch the native layer after explicit teardown', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);

    host.teardown();
    host.setCanvasActive(false);

    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('createTauriRenderCoreHost — layer lifecycle', () => {
  it('setCanvasActive fires set_canvas_active', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.setCanvasActive(true);
    expect(invoke).toHaveBeenCalledWith('set_canvas_active', { active: true });
  });

  it('setCanvasActive STILL invokes after the host latches dead (other voids do not)', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc down'));
    const host = make(invoke, onHostDead);

    // Latch dead via a normal void method's first rejection.
    host.setBackground(0x111111, 0x222222, 1);
    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1);

    invoke.mockClear();
    // A regular void is a no-op once dead; setCanvasActive is EXEMPT (it only
    // touches the main-thread layer, still valid) — the dispose `false` must
    // reach native or a stale Metal frame remains visible after renderer death.
    host.setViewport(1, 2, 3, 4, 5, 6);
    expect(invoke).not.toHaveBeenCalled();
    host.setCanvasActive(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('set_canvas_active', { active: false });
  });
});

describe('createTauriRenderCoreHost — queue coalescing (native pan/zoom feel)', () => {
  /**
   * Queue a slow `apply_deltas` that blocks the FIFO, returning the release
   * handle plus the recorded `(cmd, args)` log. Every command issued after it
   * sits in `pendingInvokes` until the release, which is exactly the state a
   * pan reaches on native: frames are produced faster than the IPC round-trip
   * drains them.
   */
  function withBlockedQueue() {
    let release!: (value: unknown) => void;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const calls: Array<[string, unknown]> = [];
    const invoke = vi.fn<TauriInvoke>((cmd, args) => {
      calls.push([cmd, args]);
      return cmd === 'apply_deltas' ? blocked : Promise.resolve(undefined);
    });
    const host = make(invoke);
    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    return { host, calls, release, delta };
  }

  const argsOf = (calls: Array<[string, unknown]>, cmd: string): unknown[] =>
    calls.filter(([c]) => c === cmd).map(([, a]) => a);

  it('collapses superseded set_viewport pushes into the newest camera', async () => {
    const { host, calls, release, delta } = withBlockedQueue();

    // Three frames' worth of camera while the queue is blocked. Only the last
    // one describes where the user actually is — the earlier two are dead
    // history that would only add round-trips and lag the camera behind.
    host.setViewport(1, 1, 1, 800, 600, 2);
    host.setViewport(2, 2, 1, 800, 600, 2);
    host.setViewport(3, 3, 1, 800, 600, 2);

    release(0);
    await delta;
    await flush();

    expect(argsOf(calls, 'set_viewport')).toEqual([
      { x: 3, y: 3, scale: 1, w: 800, h: 600, dpr: 2 },
    ]);
  });

  it('collapses set_chrome and set_background the same way', async () => {
    const { host, calls, release, delta } = withBlockedQueue();

    host.setChrome(new Uint8Array([1]));
    host.setChrome(new Uint8Array([2, 2]));
    host.setBackground(0x111111, 0x222222, 0);
    host.setBackground(0x333333, 0x444444, 1);

    release(0);
    await delta;
    await flush();

    expect(argsOf(calls, 'set_chrome')).toEqual([new Uint8Array([2, 2])]);
    expect(argsOf(calls, 'set_background')).toEqual([
      { bgColor: 0x333333, dotColor: 0x444444, pattern: 1 },
    ]);
  });

  it('collapses set_modifier PER NODE, never across nodes', async () => {
    const { host, calls, release, delta } = withBlockedQueue();

    host.setModifier(7, 1, 1);
    host.setModifier(9, 5, 5);
    host.setModifier(7, 2, 2); // supersedes node 7 only

    release(0);
    await delta;
    await flush();

    // Node 9's overlay must survive — collapsing it into node 7 would drop a
    // second dragged node's preview entirely.
    expect(argsOf(calls, 'set_modifier')).toEqual([
      { id: 7, tx: 2, ty: 2 },
      { id: 9, tx: 5, ty: 5 },
    ]);
  });

  it('never collapses apply_deltas — each incremental carries unique edits', async () => {
    const { host, calls, release, delta } = withBlockedQueue();

    host.applyDeltas(new Uint8Array([2]).buffer);
    host.applyDeltas(new Uint8Array([3]).buffer);

    release(0);
    await delta;
    await flush();
    await flush();

    // Three deltas issued, three delivered: dropping one loses those edits
    // permanently (an incremental is a diff, not a snapshot).
    expect(argsOf(calls, 'apply_deltas')).toEqual([
      new Uint8Array([1]),
      new Uint8Array([2]),
      new Uint8Array([3]),
    ]);
  });

  it('does not collapse a set_modifier across an intervening clean_modifiers', async () => {
    const { host, calls, release, delta } = withBlockedQueue();

    host.setModifier(7, 1, 1);
    host.cleanModifiers();
    host.setModifier(7, 2, 2);

    release(0);
    await delta;
    await flush();

    // Collapsing the two set_modifiers into the first slot would reorder them
    // BEFORE the clean, so the clean would wipe the live overlay and the node
    // would snap back to its committed position mid-drag.
    expect(calls.map(([cmd]) => cmd)).toEqual([
      'apply_deltas',
      'set_modifier',
      'clean_modifiers',
      'set_modifier',
    ]);
    expect(argsOf(calls, 'set_modifier')).toEqual([
      { id: 7, tx: 1, ty: 1 },
      { id: 7, tx: 2, ty: 2 },
    ]);
  });
});
