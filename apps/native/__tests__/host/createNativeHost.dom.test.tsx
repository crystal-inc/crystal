import { beforeEach, describe, expect, it, vi } from 'vitest';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { createNativeHost } from '../../src/host/createNativeHost';

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: vi.fn() }));

describe('createNativeHost', () => {
  beforeEach(() => {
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

  it('uses Tauri dialog and filesystem persistence', async () => {
    vi.mocked(save).mockResolvedValue('/tmp/export.txt');
    const host = createNativeHost();

    await expect(host.files.save('hello', 'export.txt', 'text/plain')).resolves.toBe('saved');
    expect(save).toHaveBeenCalledWith({ defaultPath: 'export.txt' });
    expect(writeFile).toHaveBeenCalledWith('/tmp/export.txt', new TextEncoder().encode('hello'));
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
});
