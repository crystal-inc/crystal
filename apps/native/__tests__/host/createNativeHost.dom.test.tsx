import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createNativeHost } from '../../src/host/createNativeHost';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: vi.fn((path: string) => 'asset://' + path),
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: vi.fn() }));

describe('createNativeHost', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(convertFileSrc).mockReset();
    vi.mocked(convertFileSrc).mockImplementation((path: string) => 'asset://' + path);
    vi.mocked(open).mockReset();
    vi.mocked(save).mockReset();
    vi.mocked(writeFile).mockReset();
    window.history.replaceState(null, '', '/');
  });

  it('provides native capabilities without exposing target identity', () => {
    const host = createNativeHost();

    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer.kind).toBe('native');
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

    await expect(host.files.save('hello', 'export.txt', 'text/plain')).resolves.toBe('saved');
    expect(save).toHaveBeenCalledWith({ defaultPath: 'export.txt' });
    expect(writeFile).toHaveBeenCalledWith('/tmp/export.txt', new TextEncoder().encode('hello'));
  });

  it('returns local references from the native picker', async () => {
    vi.mocked(open).mockResolvedValue([
      '/Users/example/mockup.png',
      '/Users/example/notes.md',
    ]);

    await expect(createNativeHost().files.pickLocalFiles?.()).resolves.toEqual([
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
    ]);
    expect(open).toHaveBeenCalledWith({
      multiple: true,
      directory: false,
    });
  });

  it('returns no references when selection is cancelled', async () => {
    vi.mocked(open).mockResolvedValue(null);
    await expect(createNativeHost().files.pickLocalFiles?.()).resolves.toEqual([]);
  });

  it('uses webview history for product paths', () => {
    const host = createNativeHost();
    const listener = vi.fn();
    const unsubscribe = host.navigation.subscribe(listener);

    host.navigation.push('/editor/native');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(host.navigation.currentPath()).toBe('/editor/native');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it('syncs native toolbar glass geometry through a dedicated capability', async () => {
    vi.mocked(invoke).mockResolvedValue('liquid');
    const host = createNativeHost();
    const rects = [
      { role: 'bar' as const, x: 12, y: 24, width: 80, height: 40, cornerRadius: 20 },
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
});
