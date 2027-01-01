import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import type { RasterExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import type { ProfileRecordingHost } from '@/platform';

/**
 * Wiring coverage for `useCanvasEngine`. We mock the render-core engine factory
 * (`createRenderCoreEngine`) + the loader so no real WASM module is constructed:
 * the test proves that the ONE render-core backend mounts with the REAL
 * stateProvider, and that any failure surfaces a VISIBLE typed FATAL status
 * (`rendererStatus`) rather than silently descending to a fallback (there is none).
 */

// ── Mocks ────────────────────────────────────────────────────────────────────

const forkInit = vi.fn();
const getExportChannel = vi.fn<() => RasterExportChannel | null>(() => null);
type LocalSceneChangeStub = { affectedIds: readonly string[] };
const getLocalScene = vi.fn<
  () => {
    subscribe(listener: (change: LocalSceneChangeStub) => void): () => void;
  } | null
>(() => null);
const sceneReveal = { set: vi.fn() };
const canvasAnimations = { acquire: vi.fn() };
const firstFrameListeners = new Set<() => void>();
const subscribeFirstFrame = vi.fn((listener: () => void) => {
  firstFrameListeners.add(listener);
  return () => {
    firstFrameListeners.delete(listener);
  };
});
/** What the real engine does on its first Full frame after the graph binds. */
function paintFirstFrame(): void {
  for (const listener of [...firstFrameListeners]) listener();
}
const forkEngine = {
  subscribeFirstFrame,
  requestFirstFrame: vi.fn(),
  sceneReveal,
  canvasAnimations,
  init: forkInit,
  destroy: vi.fn(),
  markDirty: vi.fn(),
  invalidateLocalSceneChange: vi.fn(),
  getLocalScene,
  getExportChannel,
  reapplyAfterRestore: vi.fn(),
  paintNow: vi.fn(),
  // The fork mirrors the real RenderCoreCanvasEngine's DEV-path surface, exercised
  // by mountRenderCore's `if (import.meta.env.DEV)` block (DEV is true under vitest).
  // `getExportChannel` (above) + `setFrameMetricsSink` are invoked SYNCHRONOUSLY
  // during mount: omit either and the mount throws, so the hook would report a
  // FALSE fatal state and the "happy path" test would validate the wrong branch.
  setFrameMetricsSink: vi.fn(),
  settleToFull: vi.fn(),
  setDebugTiles: vi.fn(),
  setPhantomCheck: vi.fn(),
};
const createRenderCoreEngine = vi.fn(
  (_core: unknown, _canvas: unknown) => forkEngine,
);

vi.mock('@/features/editor/core/engine/setupEngine', () => ({
  createRenderCoreEngine: (core: unknown, canvas: unknown) =>
    createRenderCoreEngine(core, canvas),
}));

const loadedCore = { teardown: vi.fn(), samplePixel: vi.fn(() => null) };
// `(canvas, callbacks)` mirrors the real `loadRenderCore` signature so the
// context-restore spec can read the callbacks back off `mock.calls`.
const loadRenderCore = vi.fn((_canvas: unknown, _callbacks?: unknown) =>
  Promise.resolve(loadedCore),
);

vi.mock('@/features/editor/core/render-core/loadRenderCore', () => ({
  loadRenderCore: (canvas: unknown, callbacks?: unknown) =>
    loadRenderCore(canvas, callbacks),
}));

// Most wiring controls use an identity sentinel. The stylesheet-readiness
// control installs the actual provider to exercise its strict synchronous theme read.
const realStateProvider = { __real__: true };
let providerForMount: object = realStateProvider;
vi.mock('@/features/editor/core/engine/stateProvider', () => ({
  createStateProvider: () => providerForMount,
}));

const detachAccessibility = vi.fn();
const attachCanvasAccessibility = vi.fn(
  (_container: HTMLElement, _provider: unknown) => detachAccessibility,
);
vi.mock('@/features/editor/core/accessibility', () => ({
  attachCanvasAccessibility: (container: HTMLElement, provider: unknown) =>
    attachCanvasAccessibility(container, provider),
}));

const clientHost = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/platform', () => ({
  getClientHost: () => clientHost.get(),
}));

import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { EngineSystem } from '@repo/renderer';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import { RenderCoreCanvasEngine } from '@repo/renderer/render-core/RenderCoreCanvasEngine';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { getCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { getCurrentPresence } from '@/features/editor/core/engine/presenceProvider';
import { readEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { usePerformanceTab } from '@/features/editor/devtools/tabs/performance/usePerformanceTab';

function mountWithContainer(
  width = 0,
  height = 0,
  controller = new AbortController(),
) {
  const ref = createRef<HTMLDivElement>();
  const div = document.createElement('div');
  Object.defineProperties(div, {
    clientWidth: { configurable: true, value: width },
    clientHeight: { configurable: true, value: height },
  });
  document.body.appendChild(div);
  (ref as { current: HTMLDivElement | null }).current = div;
  const result = renderHook(() => useCanvasEngine(ref, controller.signal));
  return { result, div, controller };
}

async function recordQualificationViewport() {
  let sessionCounter = 0;
  const begin = vi.fn<ProfileRecordingHost['begin']>(async () => {
    sessionCounter += 1;
    return {
      sessionId: `viewport-session-${sessionCounter}`,
      path: '/tmp/profile.ndjson',
    };
  });
  const finish = vi.fn<ProfileRecordingHost['finish']>(
    async () => '/tmp/profile.ndjson',
  );
  const host: ProfileRecordingHost = {
    begin,
    append: vi.fn(async () => undefined),
    finish,
  };
  const profiler = renderHook(() => usePerformanceTab(() => false, host));

  act(() => profiler.result.current.startRecording());
  await waitFor(() => expect(begin).toHaveBeenCalledOnce());
  const viewport = begin.mock.calls[0]![0].qualification?.viewport;
  act(() => profiler.result.current.stopRecording());
  await waitFor(() => expect(finish).toHaveBeenCalledOnce());
  profiler.unmount();
  return viewport;
}

describe('useCanvasEngine: one render-core backend', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    providerForMount = realStateProvider;
    clientHost.get.mockReturnValue({ renderer: { kind: 'wasm' } });
    getExportChannel.mockReturnValue(null);
    getLocalScene.mockReturnValue(null);
    loadRenderCore.mockImplementation(() => Promise.resolve(loadedCore));
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
    window.history.replaceState({}, '', '/');
    // jsdom has no ResizeObserver; the hook observes the container on mount.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('innerWidth', 1_440);
    vi.stubGlobal('innerHeight', 900);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
  });

  it('reports ready with the real provider before the first painted frame', async () => {
    firstFrameListeners.clear();
    const presence = getCurrentPresence();
    mountWithContainer();
    expect(loadRenderCore).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(createRenderCoreEngine).toHaveBeenCalledTimes(1),
    );
    expect(createRenderCoreEngine).toHaveBeenCalledWith(
      loadedCore,
      expect.any(HTMLCanvasElement),
    );
    // The fork captures the concrete presence belonging to this view.
    expect(forkInit).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      realStateProvider,
      presence,
    );
    await waitFor(() =>
      expect(useRendererStatusStore.getState().status).toEqual({
        kind: 'ready',
      }),
    );
    // Ready is engine initialization; nothing has been drawn yet.
    expect(useRendererStatusStore.getState().firstFramePainted).toBe(false);
    expect(subscribeFirstFrame).toHaveBeenCalledTimes(1);

    act(() => paintFirstFrame());

    expect(useRendererStatusStore.getState().firstFramePainted).toBe(true);
  });

  it('waits for the first painted frame of each page, until it unmounts', async () => {
    firstFrameListeners.clear();
    const { result } = mountWithContainer();
    await waitFor(() => expect(firstFrameListeners.size).toBe(1));
    act(() => paintFirstFrame());
    const opening = () => useRendererStatusStore.getState().openingPageId;
    expect(opening()).toBeNull();

    act(() => useActivePageStore.getState().setActivePageId('next-page'));
    expect(opening()).toBe('next-page');
    act(() => paintFirstFrame());
    expect(opening()).toBeNull();

    result.unmount();
    expect(firstFrameListeners.size).toBe(0);
  });

  it.each(['wasm', 'native'] as const)(
    'exposes screen-only insertion presentation through the actual %s canvas engine port',
    async (kind) => {
      if (kind === 'native')
        clientHost.get.mockReturnValue({
          renderer: {
            kind,
            createHost: () => ({ setCanvasActive: vi.fn(), teardown: vi.fn() }),
          },
        });
      const { result } = mountWithContainer();
      await waitFor(() =>
        expect(createRenderCoreEngine).toHaveBeenCalledOnce(),
      );
      const port = getCurrentCanvasEngine();
      expect(port?.canvasAnimations).toBe(canvasAnimations);
      expect(port?.sceneReveal).toBe(sceneReveal);
      port?.sceneReveal?.set([
        { nodeId: 'new-section', clip: 0.5, opacity: 0 },
      ]);
      expect(sceneReveal.set).toHaveBeenCalledWith([
        { nodeId: 'new-section', clip: 0.5, opacity: 0 },
      ]);
      result.unmount();
    },
  );

  it('attaches accessibility and forwards LocalScene changes until teardown', async () => {
    let resolveStartup!: (core: typeof loadedCore) => void;
    const startup = new Promise<typeof loadedCore>((resolve) => {
      resolveStartup = resolve;
    });
    loadRenderCore.mockReturnValueOnce(startup);
    const retired = mountWithContainer();
    expect(attachCanvasAccessibility).toHaveBeenCalledOnce();
    expect(attachCanvasAccessibility).toHaveBeenCalledWith(
      retired.div,
      realStateProvider,
    );
    expect(detachAccessibility).not.toHaveBeenCalled();

    retired.result.unmount();
    expect(detachAccessibility).toHaveBeenCalledOnce();
    await act(async () => resolveStartup(loadedCore));
    expect(loadedCore.teardown).toHaveBeenCalledOnce();
    expect(createRenderCoreEngine).not.toHaveBeenCalled();
    expect(retired.div.querySelector('canvas')).toBeNull();

    vi.clearAllMocks();
    let notifyChange = (_change: LocalSceneChangeStub): void => {};
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(
      (listener: (change: LocalSceneChangeStub) => void) => {
        notifyChange = listener;
        return unsubscribe;
      },
    );
    getLocalScene.mockReturnValue({ subscribe });

    const { result, div } = mountWithContainer();

    expect(attachCanvasAccessibility).toHaveBeenCalledOnce();
    expect(attachCanvasAccessibility).toHaveBeenCalledWith(
      div,
      realStateProvider,
    );
    expect(detachAccessibility).not.toHaveBeenCalled();
    await waitFor(() => expect(subscribe).toHaveBeenCalledOnce());

    // The engine owns which changes its own systems already carried.
    const change = { affectedIds: ['a', 'b'] };
    notifyChange(change);
    expect(forkEngine.invalidateLocalSceneChange).toHaveBeenCalledWith(change);
    expect(forkEngine.markDirty).not.toHaveBeenCalled();

    result.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(detachAccessibility).toHaveBeenCalledOnce();
  });

  it('records the active canvas device viewport instead of window chrome and clears it on teardown', async () => {
    const mounted = mountWithContainer(320, 180);
    await waitFor(() => expect(createRenderCoreEngine).toHaveBeenCalledOnce());

    await expect(recordQualificationViewport()).resolves.toEqual({
      deviceWidth: 640,
      deviceHeight: 360,
      devicePixelRatio: 2,
      observedRefreshIntervalMs: 'unknown',
    });

    mounted.result.unmount();
    await expect(recordQualificationViewport()).resolves.toEqual({
      deviceWidth: 'unknown',
      deviceHeight: 'unknown',
      devicePixelRatio: 'unknown',
      observedRefreshIntervalMs: 'unknown',
    });
  });

  it('keeps the newest canvas viewport when a stale engine tears down', async () => {
    const stale = mountWithContainer(300, 150);
    await waitFor(() =>
      expect(createRenderCoreEngine).toHaveBeenCalledTimes(1),
    );
    const current = mountWithContainer(400, 200);
    await waitFor(() =>
      expect(createRenderCoreEngine).toHaveBeenCalledTimes(2),
    );

    await expect(recordQualificationViewport()).resolves.toMatchObject({
      deviceWidth: 800,
      deviceHeight: 400,
      devicePixelRatio: 2,
    });

    stale.result.unmount();
    await expect(recordQualificationViewport()).resolves.toMatchObject({
      deviceWidth: 800,
      deviceHeight: 400,
      devicePixelRatio: 2,
    });

    current.result.unmount();
  });

  it('republishes a fresh browser export channel after context restore', async () => {
    const beforeRestore = { exportNode: vi.fn() };
    const afterRestore = { exportNode: vi.fn() };
    getExportChannel
      .mockReturnValueOnce(beforeRestore)
      .mockReturnValueOnce(afterRestore);

    const { result } = mountWithContainer();
    await waitFor(() => expect(readEditorExportChannel()).toBe(beforeRestore));

    const callbacks = loadRenderCore.mock.calls[0]?.[1] as
      { onContextRestored?: (ok: boolean) => void } | undefined;
    callbacks?.onContextRestored?.(true);

    expect(forkEngine.reapplyAfterRestore).toHaveBeenCalledOnce();
    expect(readEditorExportChannel()).toBe(afterRestore);

    result.unmount();
    expect(readEditorExportChannel()).toBeNull();
  });

  it('keeps the native export channel available only for its engine lifetime', async () => {
    const channel = { exportNode: vi.fn() };
    const nativeHost = {
      setCanvasActive: vi.fn(),
      teardown: vi.fn(),
    };
    getExportChannel.mockReturnValue(channel);
    clientHost.get.mockReturnValue({
      renderer: {
        kind: 'native',
        createHost: vi.fn(() => nativeHost),
      },
    });

    const { result } = mountWithContainer();
    // Native engine startup waits for the host's text-measurement capability.
    await waitFor(() => expect(readEditorExportChannel()).toBe(channel));

    result.unmount();
    expect(readEditorExportChannel()).toBeNull();
  });

  it('sends a native output its first picture as soon as its place is known', async () => {
    const order: string[] = [];
    forkInit.mockImplementationOnce(() => void order.push('init'));
    forkEngine.paintNow.mockImplementationOnce(() => void order.push('paint'));
    const nativeHost = {
      setCanvasRect: vi.fn(() => void order.push('rect')),
      setCanvasActive: vi.fn(() => void order.push('active')),
      teardown: vi.fn(),
    };
    clientHost.get.mockReturnValue({
      renderer: { kind: 'native', createHost: () => nativeHost },
    });
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    try {
      const { result } = mountWithContainer();
      await waitFor(() => expect(order).toContain('paint'));
      expect(order).toEqual(['init', 'rect', 'active', 'paint']);
      result.unmount();
    } finally {
      frames.mockRestore();
    }
  });

  describe('whose first picture fails', () => {
    const broken = new Error('this grid cannot be laid out');

    /** The real engine over a native output that is ready once it holds the scene. */
    async function mountNativeCanvas(draw: () => void) {
      const { createStateProvider } = await vi.importActual<
        typeof import('@/features/editor/core/engine/stateProvider')
      >('@/features/editor/core/engine/stateProvider');
      providerForMount = createStateProvider();
      const graph = WorkspaceTesting.createStandaloneSceneGraph();
      graph.addNode(createNode('frame'), null);
      useSceneStore.setState({ graph });
      const engines: RenderCoreCanvasEngine[] = [];
      createRenderCoreEngine.mockImplementationOnce((core, canvas) => {
        const engine = new RenderCoreCanvasEngine(
          core as RenderCoreHost,
          canvas as HTMLCanvasElement,
        );
        const drawing: EngineSystem = {
          name: 'layout',
          init() {},
          destroy() {},
          update: draw,
        };
        engine.systems.register(drawing);
        engines.push(engine);
        return engine as never;
      });
      const nativeHost = {
        applyDeltas: vi.fn(() => 0),
        setViewport: vi.fn(),
        setChrome: vi.fn(),
        setBackground: vi.fn(),
        setModifier: vi.fn(),
        setModifierBox: vi.fn(),
        setModifierCorner: vi.fn(),
        cleanModifiers: vi.fn(),
        registerFont: vi.fn(),
        registerAsset: vi.fn(),
        registerAnimationClip: vi.fn(),
        render: vi.fn(() => 0),
        isContextLost: () => false,
        setCanvasActive: vi.fn(),
        teardown: vi.fn(),
      };
      clientHost.get.mockReturnValue({
        renderer: {
          kind: 'native',
          createHost: ({ onReady }: { onReady: () => void }) => {
            nativeHost.applyDeltas.mockImplementation(() => {
              onReady();
              return 0;
            });
            return nativeHost;
          },
        },
      });
      let queue: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) =>
        queue.push(frame),
      );
      vi.stubGlobal('cancelAnimationFrame', () => {});
      const reported = vi.fn();
      vi.stubGlobal('reportError', reported);
      const { result } = mountWithContainer(800, 600);
      await waitFor(() => expect(draw).toHaveBeenCalledOnce());
      return {
        nativeHost,
        reported,
        engine: engines[0]!,
        unmount() {
          result.unmount();
          useSceneStore.setState({ graph: null });
        },
        nextFrame() {
          const frames = queue;
          queue = [];
          for (const frame of frames) frame(performance.now());
        },
      };
    }
    const status = () => useRendererStatusStore.getState().status.kind;

    it('becomes ready with the picture of the next frame when it failed once', async () => {
      const draw = vi.fn().mockImplementationOnce(() => {
        throw broken;
      });
      const canvas = await mountNativeCanvas(draw);
      try {
        expect(status()).toBe('pending');
        expect(canvas.reported.mock.calls).toEqual([[broken]]);
        expect(canvas.nativeHost.teardown).not.toHaveBeenCalled();
        canvas.nextFrame();
        expect(canvas.nativeHost.render).toHaveBeenCalledOnce();
        expect(status()).toBe('ready');
      } finally {
        canvas.unmount();
      }
    });

    it('keeps waiting for a picture while every frame fails', async () => {
      const draw = vi.fn<() => void>(() => {
        throw broken;
      });
      const canvas = await mountNativeCanvas(draw);
      try {
        expect(() => canvas.nextFrame()).toThrow(broken);
        expect(status()).toBe('pending');
        expect(canvas.nativeHost.teardown).not.toHaveBeenCalled();
        // A later change of the file can still bring the picture.
        draw.mockImplementation(() => {});
        canvas.engine.markDirty();
        canvas.nextFrame();
        expect(status()).toBe('ready');
      } finally {
        canvas.unmount();
      }
    });
  });

  it('leaves the first picture of a web canvas to its animation frame', async () => {
    const { result } = mountWithContainer();
    await waitFor(() => expect(forkInit).toHaveBeenCalledOnce());
    expect(forkEngine.paintNow).not.toHaveBeenCalled();
    result.unmount();
  });

  it('restores the native pointer after a canvas shortcut, but not while editing text', () => {
    const restoreCursorAfterShortcut = vi.fn();
    clientHost.get.mockReturnValue({
      renderer: {
        kind: 'native',
        createHost: () => ({ setCanvasActive: vi.fn(), teardown: vi.fn() }),
        restoreCursorAfterShortcut,
      },
    });

    const { result, div } = mountWithContainer();
    const canvas = div.querySelector('canvas')!;
    let hovered = true;
    vi.spyOn(canvas, 'matches').mockImplementation(
      (selector) => selector === ':hover' && hovered,
    );

    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r' }));
    expect(restoreCursorAfterShortcut).toHaveBeenCalledOnce();

    const input = document.createElement('input');
    div.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    hovered = false;
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r' }));
    expect(restoreCursorAfterShortcut).toHaveBeenCalledOnce();

    result.unmount();
    hovered = true;
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r' }));
    expect(restoreCursorAfterShortcut).toHaveBeenCalledOnce();
  });

  it.each(['wasm', 'native'] as const)(
    'starts the %s engine only after its backend and required styles are ready',
    async (kind) => {
      const { createStateProvider, __resetThemeCacheForMeasurement } =
        await vi.importActual<
          typeof import('@/features/editor/core/engine/stateProvider')
        >('@/features/editor/core/engine/stateProvider');
      const productionProvider = createStateProvider();
      providerForMount = productionProvider;
      __resetThemeCacheForMeasurement();
      forkInit.mockImplementationOnce((_container, provider) =>
        provider.getTheme(),
      );
      const styles = [...document.head.querySelectorAll('style')].filter(
        (style) => style.textContent?.includes('--selection:'),
      );
      styles.forEach((style) => style.remove());
      const readyState = vi
        .spyOn(document, 'readyState', 'get')
        .mockReturnValue('interactive');
      const stylesheet = document.createElement('link');
      stylesheet.rel = 'stylesheet';
      stylesheet.href = '/required-product.css';
      document.head.append(stylesheet);
      let release = () => {};
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      const host = {
        setCanvasActive: vi.fn(),
        teardown: vi.fn(),
        whenReady: () => ready,
      };
      if (kind === 'native')
        clientHost.get.mockReturnValue({
          renderer: { kind, createHost: () => host },
        });
      else
        loadRenderCore.mockImplementation(async () => {
          await ready;
          return loadedCore;
        });
      expect(() => productionProvider.getTheme()).toThrow(
        'Missing required --selection canvas color token',
      );
      const mounted = mountWithContainer();
      let held: ReturnType<typeof mountWithContainer> | undefined;
      let retired: ReturnType<typeof mountWithContainer> | undefined;
      try {
        release();
        await act(async () => {
          await ready;
        });
        expect(createRenderCoreEngine).not.toHaveBeenCalled();
        expect(mounted.div.querySelector('canvas')).toBeNull();
        expect(useRendererStatusStore.getState().status.kind).toBe('pending');

        // Apply a real DOM stylesheet before the browser reports its resource ready.
        styles.forEach((style) => document.head.append(style));
        stylesheet.dispatchEvent(new Event('load'));
        await waitFor(() =>
          expect(createRenderCoreEngine).toHaveBeenCalledOnce(),
        );
        expect(forkInit).toHaveBeenCalledWith(
          mounted.div,
          providerForMount,
          getCurrentPresence(),
        );
        expect(useRendererStatusStore.getState().status.kind).not.toBe('fatal');
        mounted.result.unmount();

        // Required CSS does not replace the backend's independent readiness.
        vi.clearAllMocks();
        let releaseBackend = () => {};
        const backendReady = new Promise<void>((resolve) => {
          releaseBackend = resolve;
        });
        host.whenReady = () => backendReady;
        if (kind === 'wasm')
          loadRenderCore.mockImplementation(async () => {
            await backendReady;
            return loadedCore;
          });
        held = mountWithContainer();
        await act(async () => {
          await Promise.resolve();
        });
        expect(createRenderCoreEngine).not.toHaveBeenCalled();
        releaseBackend();
        await waitFor(() =>
          expect(createRenderCoreEngine).toHaveBeenCalledOnce(),
        );
        held.result.unmount();

        // A second owner aborted while styles are pending must never start late.
        vi.clearAllMocks();
        styles.forEach((style) => style.remove());
        retired = mountWithContainer();
        const retiredController = retired.controller;
        act(() => retiredController.abort());
        styles.forEach((style) => document.head.append(style));
        stylesheet.dispatchEvent(new Event('load'));
        await act(async () => {
          await Promise.resolve();
        });
        expect(createRenderCoreEngine).not.toHaveBeenCalled();
        expect(loadRenderCore).not.toHaveBeenCalled();
        retired.result.unmount();
      } finally {
        held?.result.unmount();
        retired?.result.unmount();
        mounted.result.unmount();
        styles.forEach((style) => document.head.append(style));
        stylesheet.remove();
        readyState.mockRestore();
        __resetThemeCacheForMeasurement();
      }
    },
  );

  it('cancels a pending native initialization when the workspace exits', async () => {
    let release = () => {};
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = {
      setCanvasActive: vi.fn(),
      teardown: vi.fn(),
      whenReady: () => ready,
    };
    clientHost.get.mockReturnValue({
      renderer: { kind: 'native', createHost: () => host },
    });
    const mounted = mountWithContainer();
    act(() => mounted.controller.abort());
    release();
    await act(async () => {
      await ready;
    });
    expect(createRenderCoreEngine).not.toHaveBeenCalled();
    expect(detachAccessibility).toHaveBeenCalledOnce();
    expect(host.teardown).toHaveBeenCalledOnce();
    mounted.result.unmount();
    expect(host.teardown).toHaveBeenCalledOnce();
  });

  it('does not start a canvas for an already closed workspace', () => {
    const controller = new AbortController();
    controller.abort();
    const mounted = mountWithContainer(0, 0, controller);
    expect(loadRenderCore).not.toHaveBeenCalled();
    expect(attachCanvasAccessibility).not.toHaveBeenCalled();
    mounted.result.unmount();
  });

  it('surfaces a typed FATAL status when the native host cannot prepare', async () => {
    const host = {
      setCanvasActive: vi.fn(),
      teardown: vi.fn(),
      whenReady: () => Promise.reject(new Error('no measurement core')),
    };
    clientHost.get.mockReturnValue({
      renderer: { kind: 'native', createHost: () => host },
    });

    const mounted = mountWithContainer();
    try {
      // The visible development status includes the backend's diagnostic.
      await waitFor(() => {
        expect(useRendererStatusStore.getState().status).toEqual({
          kind: 'fatal',
          reason: 'native render host failed to prepare: no measurement core',
        });
      });
      expect(createRenderCoreEngine).not.toHaveBeenCalled();
      expect(loadRenderCore).not.toHaveBeenCalled();
      expect(host.teardown).toHaveBeenCalledOnce();
      expect(mounted.div.querySelector('canvas')).toBeNull();
    } finally {
      mounted.result.unmount();
    }
    expect(host.teardown).toHaveBeenCalledOnce();
  });

  it('surfaces a typed FATAL status when loadRenderCore rejects: no fallback backend', async () => {
    loadRenderCore.mockImplementation(() =>
      Promise.reject(new Error('wasm fetch failed')),
    );
    const mounted = mountWithContainer();
    try {
      expect(loadRenderCore).toHaveBeenCalledOnce();
      await waitFor(() => {
        expect(useRendererStatusStore.getState().status).toEqual({
          kind: 'fatal',
          reason: 'render-core failed to load: wasm fetch failed',
        });
      });
      expect(createRenderCoreEngine).not.toHaveBeenCalled();
      expect(loadedCore.teardown).not.toHaveBeenCalled();
      expect(mounted.div.querySelector('canvas')).toBeNull();
    } finally {
      mounted.result.unmount();
    }

    const styles = [...document.head.querySelectorAll('style')].filter(
      (style) => style.textContent?.includes('--selection:'),
    );
    styles.forEach((style) => style.remove());
    const readyState = vi
      .spyOn(document, 'readyState', 'get')
      .mockReturnValue('complete');
    vi.clearAllMocks();
    const missing = mountWithContainer();
    try {
      expect(useRendererStatusStore.getState().status).toEqual({
        kind: 'fatal',
        reason:
          'Required canvas styles are unavailable: Missing required --selection canvas color token',
      });
      expect(loadRenderCore).not.toHaveBeenCalled();
      expect(createRenderCoreEngine).not.toHaveBeenCalled();
      expect(missing.div.querySelector('canvas')).toBeNull();
    } finally {
      missing.result.unmount();
      styles.forEach((style) => document.head.append(style));
      readyState.mockRestore();
    }
  });

  it('surfaces a typed FATAL status and tears down when the fork init throws', async () => {
    forkInit.mockImplementationOnce(() => {
      throw new Error('init_gl wrap failed');
    });
    const requestFirstFrame = vi.fn();
    createRenderCoreEngine.mockReturnValueOnce({
      ...forkEngine,
      requestFirstFrame,
    });
    const mounted = mountWithContainer();
    try {
      await waitFor(() => {
        expect(useRendererStatusStore.getState().status).toEqual({
          kind: 'fatal',
          reason: 'render-core engine init threw: init_gl wrap failed',
        });
      });
      expect(createRenderCoreEngine).toHaveBeenCalledOnce();
      expect(forkInit).toHaveBeenCalledOnce();
      expect(forkEngine.destroy).toHaveBeenCalledOnce();
      expect(loadedCore.teardown).toHaveBeenCalledOnce();
      expect(mounted.div.querySelector('canvas')).toBeNull();
      expect(firstFrameListeners.size).toBe(0);
      act(() => useActivePageStore.getState().setActivePageId('later-page'));
      expect(requestFirstFrame).not.toHaveBeenCalled();
    } finally {
      mounted.result.unmount();
    }
    expect(forkEngine.destroy).toHaveBeenCalledOnce();
    expect(loadedCore.teardown).toHaveBeenCalledOnce();
  });
});
