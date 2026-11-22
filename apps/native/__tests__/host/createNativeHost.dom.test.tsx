import '../../../../packages/client/product/__tests__/_setup/localStorage';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import * as nativeTextMeasurement from '../../src/host/render-core/textMeasurementCore';
import { installClientHost } from '@repo/product/platform';
import { RouterProvider } from '@/navigation/RouterProvider';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { useNavigation } from '@/navigation/RouterProvider';
import { receiveNativeInvitations } from '../../src/host/invitationDeepLink';
import {
  createNativeHost,
  replaceNativeNavigation,
} from '../../src/host/createNativeHost';

type NativeDragDropPayload =
  | {
      type: 'enter';
      paths: string[];
      position: { x: number; y: number };
    }
  | { type: 'over'; position: { x: number; y: number } }
  | {
      type: 'drop';
      paths: string[];
      position: { x: number; y: number };
    }
  | { type: 'leave' };

const nativeDragDrop = vi.hoisted(() => {
  let handler:
    | ((event: {
        event: string;
        id: number;
        payload: NativeDragDropPayload;
      }) => void)
    | undefined;
  const unlisten = vi.fn();
  const onDragDropEvent = vi.fn(
    async (nextHandler: NonNullable<typeof handler>) => {
      handler = nextHandler;
      return unlisten;
    },
  );

  return {
    onDragDropEvent,
    unlisten,
    emit(payload: NativeDragDropPayload) {
      handler?.({ event: 'tauri://drag-drop', id: 1, payload });
    },
    reset() {
      handler = undefined;
      onDragDropEvent.mockClear();
      unlisten.mockClear();
    },
  };
});

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: vi.fn((path: string) => 'asset://' + path),
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));
const deepLinks = vi.hoisted(() => {
  const handlers = new Set<(urls: string[]) => void>();
  return {
    onOpenUrl: vi.fn(async (handler: (urls: string[]) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    }),
    deliver(url: string) {
      for (const handler of [...handlers]) handler([url]);
    },
  };
});
vi.mock('@tauri-apps/plugin-deep-link', () => ({
  onOpenUrl: deepLinks.onOpenUrl,
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: vi.fn(() => ({
    onDragDropEvent: nativeDragDrop.onDragDropEvent,
  })),
}));

describe('createNativeHost', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(convertFileSrc).mockReset();
    vi.mocked(convertFileSrc).mockImplementation(
      (path: string) => 'asset://' + path,
    );
    vi.mocked(open).mockReset();
    vi.mocked(save).mockReset();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(getCurrentWebview).mockClear();
    nativeDragDrop.reset();
    window.history.replaceState(null, '', '/');
  });

  it('provides native capabilities without exposing target identity', () => {
    const host = createNativeHost();

    expect(host.measureAgentGeometry).toBeUndefined();
    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer.kind).toBe('native');
  });

  it('keeps a hidden canvas cursor invisible during native refresh and restores the arrow afterwards', () => {
    document.documentElement.classList.add('native-macos');
    vi.mocked(invoke).mockResolvedValue(undefined);
    try {
      const host = createNativeHost();
      host.renderer.setCanvasCursor?.('none');
      expect(invoke).toHaveBeenLastCalledWith(
        'set_canvas_cursor',
        expect.objectContaining({
          svg: expect.any(String),
          keyword: 'none',
        }),
      );
      host.renderer.setCanvasCursor?.('default');
      expect(invoke).toHaveBeenLastCalledWith(
        'set_canvas_cursor',
        expect.objectContaining({
          svg: null,
          keyword: 'default',
        }),
      );
    } finally {
      document.documentElement.classList.remove('native-macos');
    }
  });

  it('exposes system color sampling only when the native platform supports it', async () => {
    expect(createNativeHost().colorSampler).toBeUndefined();
    vi.mocked(invoke).mockResolvedValue({ r: 0.2, g: 0.4, b: 0.6, a: 1 });

    const host = createNativeHost({ enableColorSampling: true });

    expect(host.colorSampler).toBeDefined();
    await expect(host.colorSampler?.sample()).resolves.toEqual({
      r: 0.2,
      g: 0.4,
      b: 0.6,
      a: 1,
    });
    expect(invoke).toHaveBeenCalledWith('sample_screen_color');
  });

  it('returns cancellation without starting a system sampler for an aborted request', async () => {
    const abort = new AbortController();
    abort.abort();
    const host = createNativeHost({ enableColorSampling: true });

    await expect(host.colorSampler?.sample(abort.signal)).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('discards an aborted sample and keeps later requests out of the old system session', async () => {
    let complete!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const abort = new AbortController();
    const host = createNativeHost({ enableColorSampling: true });
    const pending = host.colorSampler?.sample(abort.signal);
    abort.abort();

    await expect(pending).resolves.toBeNull();
    await expect(host.colorSampler?.sample()).resolves.toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);

    complete({ r: 1, g: 0, b: 0, a: 1 });
    await Promise.resolve();
    vi.mocked(invoke).mockResolvedValue({ r: 0, g: 1, b: 0, a: 1 });
    await expect(host.colorSampler?.sample()).resolves.toEqual({
      r: 0,
      g: 1,
      b: 0,
      a: 1,
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('propagates sampler errors and permits a new session after failure', async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error('AppKit unavailable'));
    vi.mocked(invoke).mockResolvedValueOnce(null);
    const host = createNativeHost({ enableColorSampling: true });

    await expect(host.colorSampler?.sample()).rejects.toThrow(
      'AppKit unavailable',
    );
    await expect(host.colorSampler?.sample()).resolves.toBeNull();
  });

  it('installs the production detached native renderer by default', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'detached_renderer_create_session') {
        return {
          sessionId: '1',
          renderer: {
            rendererId: 'render-core',
            buildId: `sha256:${'a'.repeat(64)}`,
            backend: 'metal-offscreen',
            colorProfile: 'srgb',
          },
        };
      }
      if (command === 'detached_renderer_destroy_session')
        return { destroyed: true };
      throw new Error(`unexpected command ${command}`);
    });
    const host = createNativeHost();

    expect(Object.isFrozen(host.detachedRenderer)).toBe(true);
    expect(host.detachedRenderer).not.toHaveProperty('session');
    expect(host.detachedRenderer).not.toHaveProperty('renderer');
    const session = await host.detachedRenderer.createSession(
      new AbortController().signal,
    );
    expect(session.renderer.backend).toBe('metal-offscreen');
    await session.dispose();
    expect(invoke).toHaveBeenCalledWith('detached_renderer_destroy_session', {
      sessionId: '1',
    });
  });

  it('closes a retired secondary output after its pending creation and recreates the logical slot with a fresh identity', async () => {
    const measurement = nativeTextMeasurement.createNativeTextMeasurementCore;
    const measure = vi
      .spyOn(nativeTextMeasurement, 'createNativeTextMeasurementCore')
      .mockImplementation(() =>
        measurement(() => new Promise<never>(() => {}), 0),
      );
    let created!: () => void;
    let allocations = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'create_canvas_output' && allocations++ === 0)
        await new Promise<void>((resolve) => {
          created = resolve;
        });
      return undefined;
    });
    try {
      const host = createNativeHost({ enableLocalAi: true });
      expect(host.measureAgentGeometry).toBeDefined();
      if (host.renderer.kind !== 'native')
        throw new Error('Expected native renderer');
      const options = {
        outputId: 'logical-side-slot',
        onReady() {},
        onHostDead() {},
      };
      const first = host.renderer.createHost(options);
      expect(first.bindTextLayoutMetricsProvider).toBeUndefined();
      const firstId = first.outputId;
      expect(firstId).toBeTruthy();
      first.teardown();
      expect(invoke).not.toHaveBeenCalledWith(
        'close_canvas_output',
        expect.anything(),
      );
      created();
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('close_canvas_output', {
          id: firstId,
        }),
      );
      const second = host.renderer.createHost(options);
      expect(second.outputId).not.toBe(firstId);
      second.teardown();
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('close_canvas_output', {
          id: second.outputId,
        }),
      );
      const main = host.renderer.createHost({
        ...options,
        outputId: 'main-canvas',
      });
      expect(main.bindTextLayoutMetricsProvider).toBeDefined();
      main.teardown();
      expect(invoke).not.toHaveBeenCalledWith('close_canvas_output', {
        id: 'main-canvas',
      });
    } finally {
      measure.mockRestore();
    }
  });

  it('preserves a focused detached-renderer override by reference', () => {
    const detachedRenderer: SceneRasterizerHostFactoryV1 = {
      createSession(): never {
        throw new Error('injected detached renderer');
      },
    };

    const host = createNativeHost({ detachedRenderer });

    expect(host.detachedRenderer).toBe(detachedRenderer);
    expect(Object.isFrozen(detachedRenderer)).toBe(false);
    expect(host.renderer.kind).toBe('native');
  });

  it('does not accept caller-supplied renderer identity', () => {
    const compileOnly = (): void => {
      // @ts-expect-error build identity belongs to the detached session renderer
      createNativeHost({ buildId: 'caller-owned' });
    };
    expect(compileOnly).toBeTypeOf('function');
    expect(createNativeHost.toString()).not.toMatch(
      /buildId|isTauri|navigator\.userAgent|__TAURI__/,
    );
  });

  it('uses Tauri dialog and filesystem persistence', async () => {
    vi.mocked(save).mockResolvedValue('/tmp/export.txt');
    const host = createNativeHost();

    await expect(
      host.files.save('hello', 'export.txt', 'text/plain'),
    ).resolves.toBe('saved');
    expect(save).toHaveBeenCalledWith({ defaultPath: 'export.txt' });
    expect(writeFile).toHaveBeenCalledWith(
      '/tmp/export.txt',
      new TextEncoder().encode('hello'),
    );
  });

  it('maps portable picker options and reads a selected file lazily once', async () => {
    vi.mocked(open).mockResolvedValue('/Users/example/library.fig');
    vi.mocked(readFile).mockResolvedValue(new Uint8Array([1, 2, 3]));

    const result = await createNativeHost().files.pickFiles({
      selection: 'single',
      filters: [{ label: 'Figma', extensions: ['fig'] }],
    });

    expect(open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      filters: [{ name: 'Figma', extensions: ['fig'] }],
    });
    expect(readFile).not.toHaveBeenCalled();
    expect(result.status).toBe('selected');
    if (result.status !== 'selected')
      throw new Error('Expected a selected file');

    const first = await result.files[0].toFile();
    const second = await result.files[0].toFile();

    expect(first).toBe(second);
    expect(first.name).toBe('library.fig');
    expect(first.size).toBe(3);
    expect(result.files[0].localReference).toEqual({
      path: '/Users/example/library.fig',
      name: 'library.fig',
      previewUrl: 'asset:///Users/example/library.fig',
    });
    expect(readFile).toHaveBeenCalledOnce();
    expect(readFile).toHaveBeenCalledWith('/Users/example/library.fig');
  });

  it('distinguishes native picker cancellation from a system failure', async () => {
    vi.mocked(open).mockResolvedValueOnce(null);
    await expect(
      createNativeHost().files.pickFiles({ selection: 'multiple' }),
    ).resolves.toEqual({ status: 'cancelled' });

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(open).mockRejectedValueOnce(new Error('panel unavailable'));
    await expect(
      createNativeHost().files.pickFiles({ selection: 'multiple' }),
    ).resolves.toEqual({
      status: 'failed',
      code: 'system',
      retryable: true,
    });
  });

  it('maps copied macOS videos to the same lazy file reference as the picker', async () => {
    const entries = [{ path: '/Users/example/Clip.mov', kind: 'file' }];
    vi.mocked(invoke).mockResolvedValue(entries);
    vi.mocked(readFile).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const files = createNativeHost({
      enableFileClipboard: true,
      enableMixedFilePicker: true,
    }).files;
    const pasted = await files.readClipboardFiles?.();
    expect(invoke).toHaveBeenCalledWith('read_clipboard_file_entries');
    expect(readFile).not.toHaveBeenCalled();

    const picked = await files.pickFiles({
      selection: 'multiple',
      kind: 'file-or-directory',
    });
    if (picked.status !== 'selected' || !pasted?.[0])
      throw new Error('Expected the video from both sources');
    expect(pasted[0].name).toBe(picked.files[0].name);
    expect(pasted[0].localReference).toEqual(picked.files[0].localReference);
    expect((await pasted[0].toFile()).name).toBe('Clip.mov');
    expect(readFile).toHaveBeenCalledWith('/Users/example/Clip.mov');
    expect(createNativeHost().files.readClipboardFiles).toBeUndefined();
  });

  it('keeps Retina drop coordinates and preserves a dropped folder as a directory reference', async () => {
    vi.mocked(invoke).mockResolvedValue([
      { path: '/Users/example/mockup.png', kind: 'file' },
      { path: '/Users/example/Project', kind: 'directory' },
    ]);
    const devicePixelRatio = Object.getOwnPropertyDescriptor(
      window,
      'devicePixelRatio',
    );
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 2,
    });
    const listener = vi.fn();

    try {
      const unsubscribe =
        await createNativeHost().files.subscribeLocalFileDrag?.(listener);

      nativeDragDrop.emit({
        type: 'enter',
        paths: ['/Users/example/mockup.png'],
        position: { x: 820, y: 120 },
      });
      nativeDragDrop.emit({
        type: 'drop',
        paths: [
          '/Users/example/mockup.png',
          '/Users/example/Project',
          '/Users/example/missing',
        ],
        position: { x: 840, y: 140 },
      });
      await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
      expect(listener).toHaveBeenNthCalledWith(1, {
        type: 'enter',
        position: { x: 820, y: 120 },
      });
      expect(listener).toHaveBeenNthCalledWith(2, {
        type: 'drop',
        position: { x: 840, y: 140 },
        pickFiles: expect.any(Function),
      });
      expect(invoke).not.toHaveBeenCalledWith('describe_dropped_file_entries', expect.anything());
      const drop = listener.mock.calls[1]![0];
      await expect(drop.pickFiles()).resolves.toEqual([
          {
            name: 'mockup.png',
            localReference: {
              path: '/Users/example/mockup.png',
              name: 'mockup.png',
              previewUrl: 'asset:///Users/example/mockup.png',
            },
            toFile: expect.any(Function),
          },
          {
            kind: 'directory',
            name: 'Project',
            mediaType: 'inode/directory',
            localReference: {
              path: '/Users/example/Project',
              name: 'Project',
            },
            toFile: expect.any(Function),
          },
        ]);
      expect(invoke).toHaveBeenCalledWith('describe_dropped_file_entries', {
        paths: [
          '/Users/example/mockup.png',
          '/Users/example/Project',
          '/Users/example/missing',
        ],
      });

      expect(readFile).not.toHaveBeenCalled();
      nativeDragDrop.emit({ type: 'leave' });
      expect(listener).toHaveBeenNthCalledWith(3, { type: 'leave' });

      unsubscribe?.();
      expect(nativeDragDrop.unlisten).toHaveBeenCalledOnce();
    } finally {
      if (devicePixelRatio) {
        Object.defineProperty(window, 'devicePixelRatio', devicePixelRatio);
      } else {
        Reflect.deleteProperty(window, 'devicePixelRatio');
      }
    }
  });

  it('uses webview history for product paths', () => {
    const host = createNativeHost();
    const listener = vi.fn();
    const unsubscribe = host.navigation.subscribe(listener);

    host.navigation.push('/editor/native');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(host.navigation.currentPath()).toBe('/editor/native');
    expect(host.navigation.currentQuery()).toBe('');

    // A mailed auth link carries its token in the query, which the path alone would drop.
    host.navigation.push('/auth/confirm?token=from-mail');
    expect(host.navigation.currentPath()).toBe('/auth/confirm');
    expect(host.navigation.currentQuery()).toBe('?token=from-mail');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it('syncs native toolbar glass geometry through a dedicated capability', async () => {
    vi.mocked(invoke).mockResolvedValue('liquid');
    const host = createNativeHost();
    const rects = [
      {
        role: 'bar' as const,
        x: 12,
        y: 24,
        width: 80,
        height: 40,
        cornerRadius: 20,
      },
      {
        role: 'selection' as const,
        x: 18,
        y: 28,
        width: 32,
        height: 32,
        cornerRadius: 16,
      },
      {
        role: 'auxiliary' as const,
        x: 100,
        y: 24,
        width: 40,
        height: 40,
        cornerRadius: 20,
      },
    ];

    expect(host.toolbarGlass).toBeDefined();
    await expect(host.toolbarGlass!.sync(rects, 900)).resolves.toBe('liquid');
    expect(invoke).toHaveBeenCalledWith('set_toolbar_glass_rects', {
      rects,
      viewportH: 900,
    });

    await host.toolbarGlass!.clear();
    expect(invoke).toHaveBeenLastCalledWith('set_toolbar_glass_rects', {
      rects: [],
      viewportH: 900,
    });
  });

  it('keeps the dev-served document on the cookie carrier', () => {
    const host = createNativeHost({ documentLocation: { protocol: 'http:' } });

    expect(host.sessionCarrier).toEqual({ kind: 'cookie' });
  });

  it('carries the packaged document as a bearer session kept in the Keychain plugin', async () => {
    const host = createNativeHost({ documentLocation: { protocol: 'tauri:' } });
    const carrier = host.sessionCarrier;
    if (carrier.kind !== 'bearer') throw new Error('expected a bearer carrier');
    vi.mocked(invoke).mockResolvedValueOnce('refresh-kept');

    await expect(carrier.loadRefreshToken()).resolves.toBe('refresh-kept');
    await carrier.saveRefreshToken('refresh-next');
    vi.mocked(invoke).mockResolvedValueOnce(true);
    await expect(
      carrier.compareExchangeRefreshToken('refresh-next', 'pending'),
    ).resolves.toBe(true);
    await carrier.clearRefreshToken();

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['plugin:crystal-credentials|load_refresh_token'],
      [
        'plugin:crystal-credentials|save_refresh_token',
        { token: 'refresh-next' },
      ],
      [
        'plugin:crystal-credentials|compare_exchange_refresh_token',
        { expected: 'refresh-next', replacement: 'pending' },
      ],
      ['plugin:crystal-credentials|clear_refresh_token'],
    ]);
  });

  it('uses explicitly injected typed provider ports while retaining the real bearer callback owner', async () => {
    let deliver: ((urls: string[]) => void) | undefined;
    const injectedOpen = vi.fn(async () => {});
    const stop = vi.fn();
    const host = createNativeHost({
      documentLocation: { protocol: 'tauri:' },
      providerSignInPorts: {
        openUrl: injectedOpen,
        onOpenUrl: async (handler) => {
          deliver = handler;
          return stop;
        },
      },
    });
    if (host.sessionCarrier.kind !== 'bearer')
      throw new Error('expected a bearer carrier');
    const pending = host.sessionCarrier.openProviderSignIn(
      'http://localhost:3021/auth/oidc/local/start?client=native',
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(injectedOpen).toHaveBeenCalledTimes(1));
    expect(openUrl).not.toHaveBeenCalled();
    deliver?.(['crystal-auth://callback?code=actual-callback']);
    await expect(pending).resolves.toEqual({ code: 'actual-callback' });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('runs a provider sign-in in the system browser and takes the code from the deep link', async () => {
    const host = createNativeHost({ documentLocation: { protocol: 'tauri:' } });
    const carrier = host.sessionCarrier;
    if (carrier.kind !== 'bearer') throw new Error('expected a bearer carrier');
    const startUrl = 'https://api.test/auth/oidc/google/start?client=native';

    const pending = carrier.openProviderSignIn(
      startUrl,
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(startUrl));
    deepLinks.deliver('crystal-auth://callback?code=one-time');

    await expect(pending).resolves.toEqual({ code: 'one-time' });
  });
});

// Exercise the actual host history adapter with the actual auth bootstrap owner.
it.each(['https:', 'tauri:'] as const)(
  'removes the invitation query before the first %s authentication network dispatch',
  async (protocol) => {
    const actEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    window.history.replaceState(null, '', '/invitations?token=protected-proof');
    const historyLength = window.history.length;
    vi.mocked(invoke).mockImplementation(async () => {
      expect(window.location.search).toBe('');
      return 'kept-refresh';
    });
    const host = createNativeHost({ documentLocation: { protocol } });
    const restoreHost = installClientHost(host);
    const requests: string[] = [];
    const session = createBrowserAuthSession({
      baseUrl: 'https://crystal.test',
      sessionCarrier: () => host.sessionCarrier,
      fetch: async (url) => {
        expect(window.location.search).toBe('');
        expect(window.location.hash).toBe('#token=protected-proof');
        requests.push(String(url));
        return new Promise<Response>(() => {});
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          createElement(
            RouterProvider,
            null,
            createElement(
              AuthServicesProvider,
              { session },
              createElement(
                AuthBoundary,
                null,
                createElement('p', null, 'product'),
              ),
            ),
          ),
        ),
      );
      expect(requests.length).toBeGreaterThan(0);
      expect(window.history.length).toBe(historyLength);
      expect(createNativeHost().navigation.currentHash()).toBe(
        '#token=protected-proof',
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment);
      restoreHost();
      window.history.replaceState(null, '', '/');
    }
  },
);

it('uses configured public application origin, never native webview or API origin', () => {
  vi.stubEnv('VITE_PUBLIC_APP_URL', 'https://design.example.test');
  try {
    expect(createNativeHost().publicApplicationOrigin?.()).toBe(
      'https://design.example.test',
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
it('missing public application configuration is explicitly unavailable', () => {
  vi.stubEnv('VITE_PUBLIC_APP_URL', '');
  try {
    expect(createNativeHost().publicApplicationOrigin?.()).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('warm native invitation updates the actual router and survives explicit auth navigation', async () => {
  const previous = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/drafts');
  const host = createNativeHost();
  const restore = installClientHost(host);
  const capture =
    vi.fn<
      (
        intent: ReturnType<
          ReturnType<typeof useNavigation>['captureNavigation']
        >,
      ) => void
    >();
  function RouteProbe() {
    const current = useNavigation();
    return createElement(
      'div',
      null,
      createElement(
        'output',
        null,
        JSON.stringify({
          route: current.route,
          pendingTarget: current.pendingTarget,
        }),
      ),
      createElement(
        'button',
        {
          id: 'sign-in',
          onClick: () => current.navigate({ screen: 'sign-in' }),
        },
        'Sign in',
      ),
      createElement(
        'button',
        {
          id: 'sign-up',
          onClick: () => current.navigate({ screen: 'sign-up' }),
        },
        'Sign up',
      ),
      createElement(
        'button',
        { id: 'resume', onClick: () => current.resumeAfterSignIn() },
        'Resume',
      ),
      createElement(
        'button',
        { id: 'capture', onClick: () => capture(current.captureNavigation()) },
        'Capture',
      ),
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const readRoute = () =>
    JSON.parse(container.querySelector('output')!.textContent!);
  const click = (id: string) => {
    const button = container.querySelector(`#${id}`);
    if (!(button instanceof HTMLButtonElement))
      throw new Error('missing action');
    button.click();
  };
  const receiver = receiveNativeInvitations({
    scheme: 'crystal-auth',
    getCurrent: async () => null,
    onOpenUrl: deepLinks.onOpenUrl,
    deliver: (target) => replaceNativeNavigation(host.navigation, target),
  });
  try {
    await receiver.ready;
    await act(async () =>
      root.render(
        createElement(RouterProvider, null, createElement(RouteProbe)),
      ),
    );
    await act(async () =>
      deepLinks.deliver('crystal-auth://invitations#token=warm-proof'),
    );
    expect(readRoute().route).toEqual({
      screen: 'invitation',
      token: 'warm-proof',
    });
    await act(async () => click('sign-in'));
    await act(async () => click('sign-up'));
    expect(readRoute().pendingTarget).toEqual({
      screen: 'invitation',
      token: 'warm-proof',
    });
    await act(async () => click('resume'));
    expect(readRoute().route).toEqual({
      screen: 'invitation',
      token: 'warm-proof',
    });
    await act(async () => click('capture'));
    await act(async () =>
      deepLinks.deliver('crystal-auth://invitations#token=newer-proof'),
    );
    expect(capture.mock.calls[0]?.[0].isCurrent()).toBe(false);
    expect(readRoute().route).toEqual({
      screen: 'invitation',
      token: 'newer-proof',
    });
  } finally {
    receiver.dispose();
    await act(async () => root.unmount());
    container.remove();
    restore();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous);
    window.history.replaceState(null, '', '/');
  }
});

it('invitation and provider listeners remain independent while a native sign-in is outstanding', async () => {
  const host = createNativeHost({ documentLocation: { protocol: 'tauri:' } });
  if (host.sessionCarrier.kind !== 'bearer') throw new Error('expected bearer');
  const receiver = receiveNativeInvitations({
    scheme: 'crystal-auth',
    getCurrent: async () => null,
    onOpenUrl: deepLinks.onOpenUrl,
    deliver: (target) => replaceNativeNavigation(host.navigation, target),
  });
  await receiver.ready;
  const pending = host.sessionCarrier.openProviderSignIn(
    'https://api.test/auth/oidc/google/start?client=native',
    new AbortController().signal,
  );
  try {
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
    deepLinks.deliver('crystal-auth://invitations#token=recipient');
    expect(window.location.hash).toBe('#token=recipient');
    deepLinks.deliver('crystal-auth://callback?code=provider-code');
    await expect(pending).resolves.toEqual({ code: 'provider-code' });
    expect(window.location.pathname).toBe('/invitations');
    expect(window.location.hash).toBe('#token=recipient');
  } finally {
    receiver.dispose();
    window.history.replaceState(null, '', '/');
  }
});
it('only installs the local close handshake on hosts with native local libraries', () => {
  expect(createNativeHost().registerCloseBarrier).toBeUndefined();
  expect(
    createNativeHost({ enableLocalLibrary: true }).registerCloseBarrier,
  ).toBeTypeOf('function');
});
