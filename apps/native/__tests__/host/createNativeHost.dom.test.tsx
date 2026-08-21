import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createNativeHost } from '../../src/host/createNativeHost';
import { readHostPlatform } from '../../src/host/hostPlatform';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: vi.fn() }));

describe('createNativeHost', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(save).mockReset();
    vi.mocked(writeFile).mockReset();
    window.history.replaceState(null, '', '/');
  });

  it('provides native capabilities without exposing target identity', () => {
    const host = createNativeHost({ platform: 'macos' });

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
    const host = createNativeHost({ platform: 'macos' });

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

    const host = createNativeHost({ platform: 'macos', detachedRenderer });

    expect(host.detachedRenderer).toBe(detachedRenderer);
    expect(Object.isFrozen(detachedRenderer)).toBe(false);
    expect(host.renderer.kind).toBe('native');
  });

  it('does not accept caller-supplied renderer identity', () => {
    const compileOnly = (): void => {
      // @ts-expect-error build identity belongs to the detached session renderer
      createNativeHost({ platform: 'macos', buildId: 'caller-owned' });
    };
    expect(compileOnly).toBeTypeOf('function');
    expect(createNativeHost.toString()).not.toMatch(
      /buildId|isTauri|navigator\.userAgent|__TAURI__/,
    );
  });

  it('uses Tauri dialog and filesystem persistence', async () => {
    vi.mocked(save).mockResolvedValue('/tmp/export.txt');
    const host = createNativeHost({ platform: 'macos' });

    await expect(host.files.save('hello', 'export.txt', 'text/plain')).resolves.toBe('saved');
    expect(save).toHaveBeenCalledWith({ defaultPath: 'export.txt' });
    expect(writeFile).toHaveBeenCalledWith('/tmp/export.txt', new TextEncoder().encode('hello'));
  });

  it('uses webview history for product paths', () => {
    const host = createNativeHost({ platform: 'macos' });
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
    const host = createNativeHost({ platform: 'macos' });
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

describe('the local bridge, per platform', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('offers it on macOS, where a loopback listener stays alive', () => {
    expect(createNativeHost({ platform: 'macos' }).localBridge).toBeDefined();
  });

  it('omits it on iOS, which shares this exact frontend with macOS', () => {
    // Not a throwing implementation: an ABSENT optional property cannot be
    // called, so the product's sync entry point is unreachable here at compile
    // time rather than failing in front of a designer.
    expect(createNativeHost({ platform: 'ios' }).localBridge).toBeUndefined();
    expect('localBridge' in createNativeHost({ platform: 'ios' })).toBe(false);
  });

  it('omits it on a platform nobody has checked', () => {
    expect(createNativeHost({ platform: 'other' }).localBridge).toBeUndefined();
  });
});

describe('readHostPlatform', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('takes the answer from the shell, which compiled it in', async () => {
    vi.mocked(invoke).mockResolvedValue('ios');

    await expect(readHostPlatform()).resolves.toBe('ios');
    expect(invoke).toHaveBeenCalledWith('host_platform');
  });

  it('never sniffs the browser for it', () => {
    // iPadOS reports itself as a Mac in desktop mode, so a frontend that
    // guessed would hand an iPad every decision meant for macOS.
    expect(readHostPlatform.toString()).not.toMatch(/navigator|userAgent|platform\s*===\s*['"]Mac/);
  });

  it('answers "other" when there is nobody to ask, or the word is unknown', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('no shell'));
    await expect(readHostPlatform()).resolves.toBe('other');

    vi.mocked(invoke).mockResolvedValue('freebsd');
    await expect(readHostPlatform()).resolves.toBe('other');

    vi.mocked(invoke).mockResolvedValue('constructor');
    await expect(readHostPlatform()).resolves.toBe('other');
  });
});
