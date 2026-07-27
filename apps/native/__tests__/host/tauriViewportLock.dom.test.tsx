import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureTauriViewport } from '../../src/host/tauriViewportLock';

describe('configureTauriViewport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.classList.remove('native-macos');
  });

  it('applies and restores the page zoom lock', () => {
    document.head.innerHTML =
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">';

    const cleanup = configureTauriViewport(document);
    const meta = document.querySelector('meta[name="viewport"]');
    expect(meta?.getAttribute('content')).toContain('user-scalable=no');

    cleanup();
    expect(meta?.getAttribute('content')).toBe(
      'width=device-width, initial-scale=1.0',
    );
  });

  it('does not derive an OS identity from the user agent', () => {
    // iPadOS reports `MacIntel` in desktop mode. Platform sniffing here would
    // hand an iPad the macOS titlebar chrome it has no traffic lights for —
    // the OS comes from the Rust `host_platform` command instead (see
    // `nativePlatformClass.ts`).
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    document.head.innerHTML =
      '<meta name="viewport" content="width=device-width">';

    const cleanup = configureTauriViewport(document);

    expect(document.documentElement.classList.contains('native-macos')).toBe(
      false,
    );
    cleanup();
  });

  it('is a no-op when the document has no viewport meta', () => {
    document.head.innerHTML = '';

    const cleanup = configureTauriViewport(document);

    expect(document.querySelector('meta[name="viewport"]')).toBeNull();
    expect(() => cleanup()).not.toThrow();
  });
});
