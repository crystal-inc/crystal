import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolbarGlassHost } from '@/platform';
import {
  measureNativeToolbarGlassRects,
  connectNativeToolbarGlass,
  syncNativeToolbarGlass,
} from '@/features/editor/templates/primary/toolbarGlass';

class FakeResizeObserver {
  constructor(_callback: ResizeObserverCallback) {}
  observe(): void {}
  disconnect(): void {}
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function installAnimationFrames() {
  let nextFrame = 1;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  return () => {
    const frame = frames.entries().next().value;
    if (!frame) throw new Error('Expected an animation frame');
    const [id, callback] = frame;
    frames.delete(id);
    callback(performance.now());
  };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function rect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    width,
    height,
    top: y,
    right: x + width,
    bottom: y + height,
    left: x,
    toJSON: () => ({}),
  };
}

describe('native toolbar glass geometry', () => {
  it('measures the root when it is a native toolbar glass surface', () => {
    const root = document.createElement('div');
    root.dataset.nativeToolbarGlass = 'bar';
    root.getBoundingClientRect = () => rect(120, 640, 80, 40);

    expect(measureNativeToolbarGlassRects(root)).toEqual([
      { role: 'bar', x: 120, y: 640, width: 80, height: 40, cornerRadius: 20 },
    ]);
  });

  it('measures native-surface descendants in stable role order', () => {
    const root = document.createElement('div');
    const auxiliary = document.createElement('div');
    auxiliary.dataset.nativeToolbarGlass = 'auxiliary';
    auxiliary.getBoundingClientRect = () => rect(280, 640, 80, 40);
    const bar = document.createElement('div');
    bar.dataset.nativeToolbarGlass = 'bar';
    bar.getBoundingClientRect = () => rect(120, 640, 120, 40);
    const selection = document.createElement('div');
    selection.dataset.nativeToolbarGlass = 'selection';
    selection.getBoundingClientRect = () => rect(160, 580, 40, 40);
    const tabBlur = document.createElement('div');
    tabBlur.dataset.nativeToolbarGlass = 'tabBlur';
    tabBlur.getBoundingClientRect = () => rect(150, 72, 138, 10);
    root.append(auxiliary, tabBlur, bar, selection);

    expect(measureNativeToolbarGlassRects(root)).toEqual([
      { role: 'bar', x: 120, y: 640, width: 120, height: 40, cornerRadius: 20 },
      {
        role: 'selection',
        x: 160,
        y: 580,
        width: 40,
        height: 40,
        cornerRadius: 20,
      },
      {
        role: 'auxiliary',
        x: 280,
        y: 640,
        width: 80,
        height: 40,
        cornerRadius: 20,
      },
      {
        role: 'tabBlur',
        x: 150,
        y: 72,
        width: 138,
        height: 10,
        cornerRadius: 0,
      },
    ]);
  });

  it('keeps the last positive-size candidate for each native role', () => {
    const root = document.createElement('div');
    const first = document.createElement('div');
    first.dataset.nativeToolbarGlass = 'bar';
    first.getBoundingClientRect = () => rect(10, 20, 100, 40);
    const last = document.createElement('div');
    last.dataset.nativeToolbarGlass = 'bar';
    last.getBoundingClientRect = () => rect(30, 40, 60, 20);
    root.append(first, last);

    expect(measureNativeToolbarGlassRects(root)).toEqual([
      { role: 'bar', x: 30, y: 40, width: 60, height: 20, cornerRadius: 10 },
    ]);
  });

  it('excludes content markers and zero-size native surfaces', () => {
    const root = document.createElement('div');
    const content = document.createElement('div');
    content.dataset.nativeToolbarGlass = 'content';
    content.getBoundingClientRect = () => rect(10, 10, 10, 10);
    const collapsed = document.createElement('div');
    collapsed.dataset.nativeToolbarGlass = 'selection';
    collapsed.getBoundingClientRect = () => rect(0, 0, 0, 40);
    root.append(content, collapsed);

    expect(measureNativeToolbarGlassRects(root)).toEqual([]);
  });

  it('replaces an earlier root candidate with a later matching descendant', () => {
    const root = document.createElement('div');
    root.dataset.nativeToolbarGlass = 'auxiliary';
    root.getBoundingClientRect = () => rect(10, 10, 40, 40);
    const descendant = document.createElement('div');
    descendant.dataset.nativeToolbarGlass = 'auxiliary';
    descendant.getBoundingClientRect = () => rect(20, 20, 80, 20);
    root.append(descendant);

    expect(measureNativeToolbarGlassRects(root)).toEqual([
      { role: 'auxiliary', x: 20, y: 20, width: 80, height: 20, cornerRadius: 10 },
    ]);
  });

  it('enables CSS transparency only after the native surface is ready', async () => {
    const root = document.createElement('div');
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockResolvedValue('liquid'),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const pending = syncNativeToolbarGlass(root, host, 900);
    expect(root.dataset.nativeToolbarGlassMode).toBeUndefined();
    await pending;

    expect(host.sync).toHaveBeenCalledWith([], 900);
    expect(root.dataset.nativeToolbarGlassMode).toBe('liquid');
  });
});

describe('native toolbar glass lifecycle', () => {
  it('refreshes a pure position change when the tab geometry publisher moves', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const runFrame = installAnimationFrames();
    const root = document.createElement('div');
    root.dataset.nativeToolbarGlass = 'tabBlur';
    let bounds = rect(150, 72, 138, 10);
    root.getBoundingClientRect = () => bounds;
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockResolvedValue('vibrancy'),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const connection = connectNativeToolbarGlass(root, host);
    runFrame();
    await flushPromises();

    bounds = rect(230, 72, 138, 10);
    connection.refresh();
    runFrame();
    await flushPromises();

    expect(host.sync).toHaveBeenLastCalledWith(
      [
        {
          role: 'tabBlur',
          x: 230,
          y: 72,
          width: 138,
          height: 10,
          cornerRadius: 0,
        },
      ],
      window.innerHeight,
    );
    connection();
  });

  it('serializes overlapping schedules and sends the latest geometry after completion', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const runFrame = installAnimationFrames();
    const root = document.createElement('div');
    root.dataset.nativeToolbarGlass = 'bar';
    let bounds = rect(10, 20, 80, 40);
    root.getBoundingClientRect = () => bounds;
    const first = deferred<'liquid'>();
    const second = deferred<'liquid'>();
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const dispose = connectNativeToolbarGlass(root, host);
    runFrame();
    expect(host.sync).toHaveBeenCalledTimes(1);

    bounds = rect(30, 40, 120, 40);
    window.dispatchEvent(new Event('resize'));
    runFrame();
    expect(host.sync).toHaveBeenCalledTimes(1);

    first.resolve('liquid');
    await flushPromises();
    expect(host.sync).toHaveBeenCalledTimes(2);
    expect(host.sync).toHaveBeenLastCalledWith([
      { role: 'bar', x: 30, y: 40, width: 120, height: 40, cornerRadius: 20 },
    ], window.innerHeight);

    second.resolve('liquid');
    await flushPromises();
    dispose();
  });

  it('waits for in-flight sync before clearing and ignores its late mode', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const runFrame = installAnimationFrames();
    const root = document.createElement('div');
    const pending = deferred<'liquid'>();
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockReturnValue(pending.promise),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const dispose = connectNativeToolbarGlass(root, host);
    runFrame();
    dispose();
    expect(host.clear).not.toHaveBeenCalled();

    pending.resolve('liquid');
    await flushPromises();
    expect(root.dataset.nativeToolbarGlassMode).toBeUndefined();
    await vi.waitFor(() => expect(host.clear).toHaveBeenCalledTimes(1));
  });

  it('serializes remounts and prevents stale teardown from clearing the replacement', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const runFrame = installAnimationFrames();
    const rootA = document.createElement('div');
    rootA.dataset.nativeToolbarGlass = 'bar';
    rootA.getBoundingClientRect = () => rect(10, 20, 80, 40);
    const rootB = document.createElement('div');
    rootB.dataset.nativeToolbarGlass = 'bar';
    rootB.getBoundingClientRect = () => rect(30, 40, 120, 40);
    const syncA = deferred<'liquid'>();
    const syncB = deferred<'liquid'>();
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockReturnValueOnce(syncA.promise).mockReturnValueOnce(syncB.promise),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const disposeA = connectNativeToolbarGlass(rootA, host);
    runFrame();
    disposeA();

    const disposeB = connectNativeToolbarGlass(rootB, host);
    runFrame();
    expect(host.sync).toHaveBeenCalledTimes(1);
    expect(host.clear).not.toHaveBeenCalled();

    syncA.resolve('liquid');
    await vi.waitFor(() => expect(host.sync).toHaveBeenCalledTimes(2));
    expect(host.sync).toHaveBeenLastCalledWith([
      { role: 'bar', x: 30, y: 40, width: 120, height: 40, cornerRadius: 20 },
    ], window.innerHeight);
    expect(host.clear).not.toHaveBeenCalled();
    expect(rootA.dataset.nativeToolbarGlassMode).toBeUndefined();

    syncB.resolve('liquid');
    await flushPromises();
    expect(rootB.dataset.nativeToolbarGlassMode).toBe('liquid');
    expect(host.clear).not.toHaveBeenCalled();

    disposeB();
    await vi.waitFor(() => expect(host.clear).toHaveBeenCalledTimes(1));
  });

  it('defers idle teardown so a synchronous remount preserves native glass', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const runFrame = installAnimationFrames();
    const rootA = document.createElement('div');
    rootA.dataset.nativeToolbarGlass = 'bar';
    rootA.getBoundingClientRect = () => rect(10, 20, 80, 40);
    const rootB = document.createElement('div');
    rootB.dataset.nativeToolbarGlass = 'bar';
    rootB.getBoundingClientRect = () => rect(30, 40, 120, 40);
    const host: ToolbarGlassHost = {
      sync: vi.fn().mockResolvedValue('liquid'),
      clear: vi.fn().mockResolvedValue(undefined),
    };

    const disposeA = connectNativeToolbarGlass(rootA, host);
    runFrame();
    await vi.waitFor(() => expect(rootA.dataset.nativeToolbarGlassMode).toBe('liquid'));
    await flushPromises();

    disposeA();
    const disposeB = connectNativeToolbarGlass(rootB, host);
    runFrame();
    expect(host.clear).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(host.sync).toHaveBeenCalledTimes(2));
    expect(rootA.dataset.nativeToolbarGlassMode).toBeUndefined();
    await vi.waitFor(() => expect(rootB.dataset.nativeToolbarGlassMode).toBe('liquid'));
    expect(host.clear).not.toHaveBeenCalled();

    disposeB();
    await vi.waitFor(() => expect(host.clear).toHaveBeenCalledTimes(1));
  });
});
