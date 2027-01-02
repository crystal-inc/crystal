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
import { convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { useNavigation } from '@/navigation/RouterProvider';
import { invoke } from '../../src/host/invokeCommand';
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
}));
vi.mock('../../src/host/invokeCommand', () => ({ invoke: vi.fn() }));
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

  it('lets the shell start and surfaces a failed main Metal host only on first use', async () => {
    const measurement = nativeTextMeasurement.createNativeTextMeasurementCore;
    const spy = vi
      .spyOn(nativeTextMeasurement, 'createNativeTextMeasurementCore')
      .mockImplementation(() =>
        measurement(() => new Promise<never>(() => {}), 0),
      );
    let fail!: (e: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      fail = reject;
    });
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === 'await_main_canvas' ? pending : undefined,
    );
    try {
      const host = createNativeHost({ platform: 'macos' });
      expect(invoke).not.toHaveBeenCalledWith('await_main_canvas');
      if (host.renderer.kind !== 'native')
        throw new Error('Expected native renderer');
      const main = host.renderer.createHost({
        outputId: 'main-canvas',
        onReady() {},
        onHostDead() {},
      });
      expect(invoke).toHaveBeenCalledWith('await_main_canvas');
      const ready = main.whenReady?.();
      fail(new Error('Metal unavailable'));
      await expect(ready).rejects.toThrow('Metal unavailable');
      main.teardown();
    } finally {
      spy.mockRestore();
    }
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

  it('gates screen sampling and releases the sampler after cancellation or failure', async () => {
    expect(createNativeHost().colorSampler).toBeUndefined();
    const host = createNativeHost({ enableColorSampling: true });
    expect(host.colorSampler).toBeDefined();

    const abort = new AbortController();
    abort.abort();
    await expect(host.colorSampler?.sample(abort.signal)).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();

    vi.mocked(invoke).mockRejectedValueOnce(new Error('AppKit unavailable'));
    await expect(host.colorSampler?.sample()).rejects.toThrow(
      'AppKit unavailable',
    );
    vi.mocked(invoke).mockResolvedValueOnce(null);
    await expect(host.colorSampler?.sample()).resolves.toBeNull();

    vi.mocked(invoke).mockResolvedValueOnce({ r: 0.2, g: 0.4, b: 0.6, a: 1 });
    await expect(host.colorSampler?.sample()).resolves.toEqual({
      r: 0.2,
      g: 0.4,
      b: 0.6,
      a: 1,
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['sample_screen_color'],
      ['sample_screen_color'],
      ['sample_screen_color'],
    ]);
  });

  it('holds background work only where the shell has it', async () => {
    expect(createNativeHost().holdBackgroundWork).toBeUndefined();
    const host = createNativeHost({ enableBackgroundWork: true });
    vi.mocked(invoke).mockResolvedValue(null);
    host.holdBackgroundWork?.();
    expect(invoke).toHaveBeenCalledWith('hold_background_work', { id: 1 });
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

    expect(host.measureAgentGeometry).toBeUndefined();
    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer.kind).toBe('native');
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

  it('cancels cleanup without waiting for the renderer', () => {
    vi.mocked(invoke).mockImplementation(() => new Promise<never>(() => {}));
    const host = createNativeHost();
    expect(host.cancelCanvasCleanup?.()).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith('cancel_canvas_cleanup');
  });

  it('retires only the main scene whose frame this host submitted', async () => {
    const measurement = nativeTextMeasurement.createNativeTextMeasurementCore;
    const measure = vi
      .spyOn(nativeTextMeasurement, 'createNativeTextMeasurementCore')
      .mockImplementation(() =>
        measurement(() => new Promise<never>(() => {}), 0),
      );
    const releases: string[] = [];
    const submissions: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command, args, options) => {
      const lease = new Headers(options?.headers).get('x-crystal-scene-lease');
      if (command === 'frame_commit') {
        submissions.push(lease ?? '');
        return new Promise<never>(() => {});
      }
      if (command === 'set_canvas_active') {
        if ((args as { active: boolean }).active) return '0:1';
        releases.push(lease ?? '');
      }
      return undefined;
    });
    try {
      const { renderer } = createNativeHost();
      if (renderer.kind !== 'native')
        throw new Error('Expected native renderer');
      for (let i = 1; i <= 2; i++) {
        const main = renderer.createHost({ onReady() {}, onHostDead() {} });
        main.setCanvasActive(true);
        main.applyDeltas(new ArrayBuffer(12));
        main.render(0, 16);
        await vi.waitFor(() => expect(submissions).toHaveLength(i));
        main.setCanvasActive(false);
        main.teardown();
        await vi.waitFor(() => expect(releases).toHaveLength(i));
      }
      expect(releases).toEqual(submissions);
      expect(releases[0]).toMatch(/^[a-f0-9]{32}$/);
      expect(releases[0]).not.toBe(releases[1]);
    } finally {
      measure.mockRestore();
    }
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

    const compileOnly = (): void => {
      // @ts-expect-error build identity belongs to the detached session renderer
      createNativeHost({ buildId: 'caller-owned' });
    };
    void compileOnly;
    expect(createNativeHost.toString()).not.toMatch(
      /buildId|isTauri|navigator\.userAgent|__TAURI__/,
    );
  });

  it('binds native file dialogs and reads a selected file lazily once', async () => {
    const { files } = createNativeHost();
    vi.mocked(open).mockResolvedValue('/Users/example/library.fig');
    vi.mocked(readFile).mockResolvedValue(new Uint8Array([1, 2, 3]));

    const result = await files.pickFiles({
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

    vi.mocked(open).mockResolvedValueOnce(null);
    await expect(files.pickFiles({ selection: 'multiple' })).resolves.toEqual({
      status: 'cancelled',
    });

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(open).mockRejectedValueOnce(new Error('panel unavailable'));
    await expect(files.pickFiles({ selection: 'multiple' })).resolves.toEqual({
      status: 'failed',
      code: 'system',
      retryable: true,
    });

    vi.mocked(save).mockResolvedValue('/tmp/export.txt');

    await expect(files.save('hello', 'export.txt', 'text/plain')).resolves.toBe(
      'saved',
    );
    expect(save).toHaveBeenCalledWith({
      defaultPath: 'export.txt',
      filters: [{ name: 'txt', extensions: ['txt'] }],
    });
    expect(writeFile).toHaveBeenCalledWith(
      '/tmp/export.txt',
      new TextEncoder().encode('hello'),
    );
  });

  it('maps copied macOS videos to the same lazy file reference as the picker', async () => {
    const entries = [{ path: '/Users/example/Clip.mov', kind: 'file' }];
    vi.mocked(invoke).mockResolvedValue(entries);
    vi.mocked(readFile).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const files = createNativeHost({
      enableFileClipboard: true,
      attachmentPicker: 'combined',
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

  it('reads the clipboard HTML only where the shell can', async () => {
    vi.mocked(invoke).mockResolvedValue('<b>copied</b>');
    const { files } = createNativeHost({ enableHtmlClipboard: true });
    await expect(files.readClipboardHtml?.()).resolves.toBe('<b>copied</b>');
    expect(invoke).toHaveBeenCalledWith('read_clipboard_html');
    expect(createNativeHost().files.readClipboardHtml).toBeUndefined();
  });

  it.each([
    { platform: 'macos', scale: 1 },
    { platform: 'linux', scale: 1 },
    { platform: 'windows', scale: 2 },
  ])(
    'uses CSS coordinates and preserves dropped folders on $platform',
    async ({ platform, scale }) => {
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
        const unsubscribe = await createNativeHost({
          platform,
        }).files.subscribeLocalFileDrag?.(listener);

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
          position: { x: 820 / scale, y: 120 / scale },
        });
        expect(listener).toHaveBeenNthCalledWith(2, {
          type: 'drop',
          position: { x: 840 / scale, y: 140 / scale },
          pickFiles: expect.any(Function),
        });
        expect(invoke).not.toHaveBeenCalledWith(
          'describe_dropped_file_entries',
          expect.anything(),
        );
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
    },
  );

  it('uses the dev cookie carrier and preserves auth queries in webview history', () => {
    const host = createNativeHost({ documentLocation: { protocol: 'http:' } });
    expect(host.sessionCarrier).toEqual({ kind: 'cookie' });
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

  it.each([
    { platform: 'macos', embeds: true },
    { platform: 'windows', embeds: false },
    { platform: 'linux', embeds: false },
  ])(
    'embeds pages inside the app on $platform: $embeds, and opens the system browser everywhere',
    async ({ platform, embeds }) => {
      const { browser } = createNativeHost({ platform, enableBrowser: true });

      expect(browser?.createSession !== undefined).toBe(embeds);
      expect(browser?.capturePage !== undefined).toBe(embeds);
      expect(browser?.checkServerCaptureOrigin !== undefined).toBe(!embeds);
      await browser!.openExternal('https://example.com/');
      expect(openUrl).toHaveBeenCalledWith('https://example.com/');
    },
  );

  it('uses the restricted native auth transport only for the bundled Windows origin', async () => {
    const carrierFor = (origin: string) =>
      createNativeHost({
        platform: 'windows',
        documentLocation: new URL(origin),
      }).sessionCarrier;
    for (const origin of [
      'http://localhost:5172',
      'https://tauri.localhost.example',
      'http://tauri.localhost:8787',
    ]) {
      expect(carrierFor(origin).kind).toBe('cookie');
    }
    const carrier = carrierFor('http://tauri.localhost');
    if (carrier.kind !== 'bearer' || !carrier.fetchAuth)
      throw new Error('expected native transport');
    expect(carrier.fetchProduct).toBeTypeOf('function');
    expect(carrier.openRealtimeSocket).toBeTypeOf('function');
    vi.mocked(invoke).mockResolvedValueOnce({ status: 204, body: '' });
    const url = 'https://crystal.test/auth/native/sign-out';
    const response = await carrier.fetchAuth(url, {
      method: 'POST',
      headers: { authorization: 'Bearer fixture' },
    });
    expect(response.status).toBe(204);
    expect(invoke).toHaveBeenCalledWith('native_auth_request', {
      url,
      method: 'POST',
      authorization: 'Bearer fixture',
      body: null,
    });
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

it('uses only the configured public application origin', () => {
  try {
    vi.stubEnv('VITE_PUBLIC_APP_URL', 'https://design.example.test');
    expect(createNativeHost().publicApplicationOrigin?.()).toBe(
      'https://design.example.test',
    );
    vi.stubEnv('VITE_PUBLIC_APP_URL', '');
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
  vi.mocked(openUrl).mockClear();
  const startUrl = 'https://api.test/auth/oidc/google/start?client=native';
  const attempt = new AbortController();
  const pending = host.sessionCarrier.openProviderSignIn(
    startUrl,
    attempt.signal,
  );
  try {
    const nativeSignIn = new URL(startUrl);
    nativeSignIn.searchParams.set('scheme', 'crystal-auth');
    await vi.waitFor(() =>
      expect(openUrl).toHaveBeenCalledWith(nativeSignIn.toString()),
    );
    deepLinks.deliver('crystal-auth://invitations#token=recipient');
    expect(window.location.hash).toBe('#token=recipient');
    deepLinks.deliver('crystal-auth://callback?code=provider-code');
    await expect(pending).resolves.toEqual({ code: 'provider-code' });
    expect(window.location.pathname).toBe('/invitations');
    expect(window.location.hash).toBe('#token=recipient');
  } finally {
    attempt.abort();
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
