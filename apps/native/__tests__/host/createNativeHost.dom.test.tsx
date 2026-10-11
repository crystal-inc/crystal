import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createNativeHost } from '../../src/host/createNativeHost';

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

  it('converts native file drag events into viewport-local references', async () => {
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
        position: { x: 240, y: 120 },
      });
      nativeDragDrop.emit({
        type: 'drop',
        paths: ['/Users/example/mockup.png', '/Users/example/notes.md'],
        position: { x: 260, y: 140 },
      });
      nativeDragDrop.emit({ type: 'leave' });

      expect(listener).toHaveBeenNthCalledWith(1, {
        type: 'enter',
        position: { x: 120, y: 60 },
      });
      expect(listener).toHaveBeenNthCalledWith(2, {
        type: 'drop',
        position: { x: 130, y: 70 },
        files: [
          {
            path: '/Users/example/mockup.png',
            name: 'mockup.png',
            previewUrl: 'asset:///Users/example/mockup.png',
          },
          {
            path: '/Users/example/notes.md',
            name: 'notes.md',
            previewUrl: 'asset:///Users/example/notes.md',
          },
        ],
        picked: [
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
            name: 'notes.md',
            localReference: {
              path: '/Users/example/notes.md',
              name: 'notes.md',
              previewUrl: 'asset:///Users/example/notes.md',
            },
            toFile: expect.any(Function),
          },
        ],
      });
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
    await carrier.clearRefreshToken();

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['plugin:crystal-credentials|load_refresh_token'],
      [
        'plugin:crystal-credentials|save_refresh_token',
        { token: 'refresh-next' },
      ],
      ['plugin:crystal-credentials|clear_refresh_token'],
    ]);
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

it('opens HTML in the system browser without a file picker', async () => {
  vi.mocked(invoke).mockClear();
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.mocked(save).mockClear();
  vi.mocked(writeFile).mockClear();
  const host = createNativeHost({ enableHtmlPreview: true });
  await host.htmlPreview!.open('<!doctype html><title>Frame</title>');
  expect(invoke).toHaveBeenCalledWith('open_html_in_browser', {
    html: '<!doctype html><title>Frame</title>',
  });
  expect(save).not.toHaveBeenCalled();
  expect(writeFile).not.toHaveBeenCalled();
});
