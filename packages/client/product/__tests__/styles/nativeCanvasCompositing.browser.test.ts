import '@/styles/index.css';
import { wireCanvasActive } from '@/features/editor/core/engine/hosts/wireCanvasActive';
import type { NativeRenderCoreHost } from '@/platform';
import { DARK_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { expect, it, vi } from 'vitest';

it('reveals the native renderer only while its canvas is active', () => {
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  root.classList.add('dark');
  const host = {
    setCanvasActive: vi.fn(),
  } as unknown as NativeRenderCoreHost;

  try {
    const chrome = getComputedStyle(root);
    const canvasBrightness = Number.parseInt(
      DARK_WORK_SURFACE_COLOR.slice(1, 3),
      16,
    );
    for (const token of ['--app-shell-bg', '--app-surface-bg']) {
      const value = chrome.getPropertyValue(token).trim();
      expect(canvasBrightness).toBeGreaterThan(
        Number.parseInt(value.slice(1, 3), 16),
      );
    }

    // The dark page background, --bg #111111 (7f7551374).
    expect(getComputedStyle(document.body).backgroundColor).toBe(
      'rgb(17, 17, 17)',
    );

    const dispose = wireCanvasActive(host);
    try {
      expect(getComputedStyle(document.body).backgroundColor).toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(host.setCanvasActive).toHaveBeenCalledWith(true);
    } finally {
      dispose();
    }

    expect(getComputedStyle(document.body).backgroundColor).toBe(
      'rgb(17, 17, 17)',
    );
    expect(host.setCanvasActive).toHaveBeenCalledWith(false);
  } finally {
    root.classList.toggle('dark', wasDark);
  }
});
