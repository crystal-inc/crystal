import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { createRef } from 'react';

/**
 * Branch + fallback + kill-switch coverage for `useCanvasEngine`. We mock the
 * engine factories (`createEngine` / `createRenderCoreEngine`) + the render-core
 * loader so no real PixiJS Application / WASM module is constructed — the test
 * proves WIRING: which engine the flag selects, that the REAL stateProvider is
 * passed to the fork, and that a render-core load failure falls back to PixiJS.
 */

// ── Mocks ────────────────────────────────────────────────────────────────────

const pixiInit = vi.fn(() => Promise.resolve());
const pixiEngine = {
  init: pixiInit,
  destroy: vi.fn(),
  markDirty: vi.fn(),
  getLocalScene: vi.fn(() => null),
  getApplication: vi.fn(() => ({})),
};
const createEngine = vi.fn(() => pixiEngine);

const forkInit = vi.fn();
const forkEngine = {
  init: forkInit,
  destroy: vi.fn(),
  markDirty: vi.fn(),
  getLocalScene: vi.fn(() => null),
  getExportChannel: vi.fn(() => null),
  reapplyAfterRestore: vi.fn(),
  // The fork mirrors the real RenderCoreCanvasEngine's DEV-path surface, exercised
  // by mountRenderCore/mountNative's `if (import.meta.env.DEV)` block (DEV is true
  // under vitest). `getExportChannel` (above) + `setFrameMetricsSink` are invoked
  // SYNCHRONOUSLY during mount — omit either and the mount throws, so the hook
  // silently falls back to PixiJS and the "happy path" tests would validate the
  // FALLBACK instead of render-core. `settleToFull` / `setDebugTiles` /
  // `setPhantomCheck` are only captured in deferred handlers (present for fidelity,
  // not to prevent a mount throw). The post-waitFor `createEngine` NOT-called
  // assertions below then genuinely prove render-core stays mounted.
  setFrameMetricsSink: vi.fn(),
  settleToFull: vi.fn(),
  setDebugTiles: vi.fn(),
  setPhantomCheck: vi.fn(),
};
const createRenderCoreEngine = vi.fn(() => forkEngine);

vi.mock('@/features/editor/core/engine/setupEngine', () => ({
  createEngine: () => createEngine(),
  createRenderCoreEngine: (core: unknown, canvas: unknown) =>
    createRenderCoreEngine(core, canvas),
}));

const loadedCore = { teardown: vi.fn() };
const loadRenderCore = vi.fn(() => Promise.resolve(loadedCore));

vi.mock('@/features/editor/core/engine/renderCore/loadRenderCore', () => ({
  loadRenderCore: (...args: unknown[]) => loadRenderCore(...args),
}));

interface NativeHostCallbacks {
  onReady?: () => void;
  onHostDead?: (reason: string) => void;
}

const nativeHostRecords: Array<{
  callbacks: NativeHostCallbacks;
  host: { teardown: ReturnType<typeof vi.fn> };
}> = [];
const createTauriRenderCoreHost = vi.fn((callbacks: NativeHostCallbacks) => {
  const host = { teardown: vi.fn() };
  nativeHostRecords.push({ callbacks, host });
  return host;
});

vi.mock('@/features/editor/core/engine/hosts/tauriRenderCoreHost', () => ({
  createTauriRenderCoreHost: (callbacks: NativeHostCallbacks) =>
    createTauriRenderCoreHost(callbacks),
}));

const nativeCanvasRectDispose = vi.fn();
const wireCanvasRect = vi.fn(() => nativeCanvasRectDispose);
vi.mock('@/features/editor/core/engine/hosts/wireCanvasRect', () => ({
  wireCanvasRect: (...args: unknown[]) => wireCanvasRect(...args),
}));

// The state provider is the REAL one — that's the point of the assertion. But
// guard against it touching a non-existent graph at construction time (it only
// builds the object; getGraph is lazy).
const realStateProvider = { __real__: true };
vi.mock('@/features/editor/core/engine/stateProvider', () => ({
  createStateProvider: () => realStateProvider,
}));

// Quiet the ancillary wiring's store reads (they're harmless but keep the test
// focused on the branch selection).
vi.mock('@/features/editor/core/preview/installPreviewConsumer', () => ({
  installPreviewConsumer: vi.fn(),
}));

const detachAccessibility = vi.fn();
const attachCanvasAccessibility = vi.fn(() => detachAccessibility);
vi.mock('@/features/editor/core/accessibility', () => ({
  attachCanvasAccessibility: (container: HTMLElement, provider: unknown) =>
    attachCanvasAccessibility(container, provider),
}));

import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { canvasBackendStatus } from '@/features/editor/core/engine/canvasBackendStatus';

function mountWithContainer() {
  const ref = createRef<HTMLDivElement>();
  const div = document.createElement('div');
  document.body.appendChild(div);
  (ref as { current: HTMLDivElement | null }).current = div;
  const result = renderHook(() => useCanvasEngine(ref));
  return { result, div };
}

function useNativeBackend(): void {
  Object.defineProperty(window, '__TAURI_INTERNALS__', {
    configurable: true,
    value: {},
  });
}

describe('useCanvasEngine — flip branch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeHostRecords.length = 0;
    canvasBackendStatus.set('loading');
    loadRenderCore.mockImplementation(() => Promise.resolve(loadedCore));
    window.history.replaceState({}, '', '/');
    vi.unstubAllEnvs();
    // jsdom has no ResizeObserver; the hook observes the container on mount.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    window.history.replaceState({}, '', '/');
  });

  it('builds the render-core fork with the real provider by DEFAULT (the flip — no override)', async () => {
    mountWithContainer();
    expect(loadRenderCore).toHaveBeenCalledTimes(1);
    expect(createEngine).not.toHaveBeenCalled();
    await waitFor(() => expect(createRenderCoreEngine).toHaveBeenCalledTimes(1));
    expect(canvasBackendStatus.get()).toBe('render-core');
    expect(forkInit).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      realStateProvider,
      presenceProvider,
    );
    // Render-core stays mounted — no silent fallback to PixiJS. Guards the
    // mock-completeness regression where a missing fork method (e.g.
    // `setFrameMetricsSink`) threw in the DEV block and the hook quietly fell
    // back to Pixi, making this test validate the fallback instead of render-core.
    expect(createEngine).not.toHaveBeenCalled();
  });

  it('builds the PixiJS engine when VITE_RENDER_CORE=0 (explicit build opt-out)', () => {
    vi.stubEnv('VITE_RENDER_CORE', '0');
    mountWithContainer();
    expect(createEngine).toHaveBeenCalledTimes(1);
    expect(createRenderCoreEngine).not.toHaveBeenCalled();
    expect(loadRenderCore).not.toHaveBeenCalled();
    expect(pixiInit).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      realStateProvider,
      presenceProvider,
    );
  });

  it('builds the render-core fork with the REAL provider when the flag is explicitly ON', async () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    mountWithContainer();

    expect(loadRenderCore).toHaveBeenCalledTimes(1);
    expect(createEngine).not.toHaveBeenCalled();

    // The fork is constructed after the async WASM load resolves.
    await waitFor(() => expect(createRenderCoreEngine).toHaveBeenCalledTimes(1));
    expect(createRenderCoreEngine).toHaveBeenCalledWith(loadedCore, expect.any(HTMLCanvasElement));
    // The fork receives the SAME production stateProvider + presenceProvider.
    expect(forkInit).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      realStateProvider,
      presenceProvider,
    );
    // Render-core stays mounted — no silent fallback to PixiJS.
    expect(createEngine).not.toHaveBeenCalled();
  });

  it('falls back to PixiJS when loadRenderCore rejects (mid-session safety net)', async () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    loadRenderCore.mockImplementation(() => Promise.reject(new Error('wasm fetch failed')));
    mountWithContainer();

    expect(loadRenderCore).toHaveBeenCalledTimes(1);
    // After the rejection the hook builds PixiJS instead — the editor still mounts.
    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(1));
    expect(createRenderCoreEngine).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(pixiInit).toHaveBeenCalledWith(
        expect.any(HTMLElement),
        realStateProvider,
        presenceProvider,
      ),
    );
    expect(canvasBackendStatus.get()).toBe('pixi');
  });

  it('mounts accessibility once beside the renderer and preserves it across fallback', async () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    loadRenderCore.mockImplementation(() => Promise.reject(new Error('wasm fetch failed')));
    const { result, div } = mountWithContainer();

    expect(attachCanvasAccessibility).toHaveBeenCalledTimes(1);
    expect(attachCanvasAccessibility).toHaveBeenCalledWith(div, realStateProvider);
    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(1));
    expect(attachCanvasAccessibility).toHaveBeenCalledTimes(1);
    expect(detachAccessibility).not.toHaveBeenCalled();

    result.unmount();
    expect(detachAccessibility).toHaveBeenCalledTimes(1);
  });

  it('falls back to PixiJS when the fork init throws', async () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    forkInit.mockImplementationOnce(() => {
      throw new Error('init_gl wrap failed');
    });
    mountWithContainer();

    await waitFor(() => expect(createRenderCoreEngine).toHaveBeenCalledTimes(1));
    // The throwing fork is torn down and PixiJS takes over for the session.
    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(1));
    expect(forkEngine.destroy).toHaveBeenCalled();
    expect(loadedCore.teardown).toHaveBeenCalled();
  });

  it('keeps failed attempts loading until a fallback initializes successfully', async () => {
    let resolvePixi!: () => void;
    pixiInit.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolvePixi = resolve;
    }));
    loadRenderCore.mockImplementation(() => Promise.reject(new Error('wasm fetch failed')));

    mountWithContainer();

    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(1));
    expect(canvasBackendStatus.get()).toBe('loading');

    resolvePixi();
    await waitFor(() => expect(canvasBackendStatus.get()).toBe('pixi'));
  });

  it('returns to loading when the successful backend tears down', async () => {
    const { result } = mountWithContainer();
    await waitFor(() => expect(canvasBackendStatus.get()).toBe('render-core'));

    result.unmount();

    expect(canvasBackendStatus.get()).toBe('loading');
  });

  it('keeps native Loading until its host acknowledges the first successful delta', () => {
    useNativeBackend();

    mountWithContainer();

    expect(createTauriRenderCoreHost).toHaveBeenCalledTimes(1);
    expect(canvasBackendStatus.get()).toBe('loading');
    const readiness = nativeHostRecords[0]!.callbacks.onReady;
    expect(readiness).toBeTypeOf('function');

    readiness!();

    expect(canvasBackendStatus.get()).toBe('render-core-native');
  });

  it('never publishes native when host death falls back before readiness', async () => {
    useNativeBackend();
    const publications: string[] = [];
    const unsubscribe = canvasBackendStatus.subscribe(() => {
      publications.push(canvasBackendStatus.get());
    });

    mountWithContainer();
    const callbacks = nativeHostRecords[0]!.callbacks;
    expect(callbacks.onReady).toBeTypeOf('function');

    callbacks.onHostDead!('initial apply rejected');
    expect(canvasBackendStatus.get()).toBe('loading');
    callbacks.onReady!();
    expect(canvasBackendStatus.get()).toBe('loading');
    await waitFor(() => expect(canvasBackendStatus.get()).toBe('render-core'));

    expect(publications).not.toContain('render-core-native');
    unsubscribe();
  });

  it('ignores native readiness that arrives after teardown', () => {
    useNativeBackend();
    const { result } = mountWithContainer();
    const readiness = nativeHostRecords[0]!.callbacks.onReady;
    expect(readiness).toBeTypeOf('function');

    result.unmount();
    readiness!();

    expect(canvasBackendStatus.get()).toBe('loading');
  });

  it('kill-switch: ?renderer=pixi forces PixiJS even with the env flag ON', () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    window.history.replaceState({}, '', '/?renderer=pixi');
    mountWithContainer();

    expect(createEngine).toHaveBeenCalledTimes(1);
    expect(loadRenderCore).not.toHaveBeenCalled();
    expect(createRenderCoreEngine).not.toHaveBeenCalled();
  });
});
