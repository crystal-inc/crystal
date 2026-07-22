import { describe, expect, it } from 'vitest';
import { configureTauriViewport } from '../../src/host/tauriViewportLock';

describe('configureTauriViewport', () => {
  it('applies and restores the page zoom lock', () => {
    document.head.innerHTML =
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">';

    const cleanup = configureTauriViewport(document);
    const meta = document.querySelector('meta[name="viewport"]');
    expect(meta?.getAttribute('content')).toContain('user-scalable=no');

    cleanup();
    expect(meta?.getAttribute('content')).toBe('width=device-width, initial-scale=1.0');
  });
});
