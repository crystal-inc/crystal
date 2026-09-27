import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetThemeCacheForMeasurement,
  createStateProvider,
} from '@/features/editor/core/engine/stateProvider';

let baseStylesheet: HTMLStyleElement;

beforeEach(() => {
  baseStylesheet = document.createElement('style');
  baseStylesheet.textContent =
    ':root { --selection: #345678; --canvas-dot: #d3d3d3; }';
  document.head.append(baseStylesheet);
  __resetThemeCacheForMeasurement();
});

afterEach(() => {
  baseStylesheet.remove();
});

describe('CanvasStateProvider theme', () => {
  it('updates the canvas accent when the stylesheet changes without changing the theme', async () => {
    const provider = createStateProvider();
    expect(provider.getTheme().selectionColor).toBe(0x345678ff);

    // Vite's CSS HMR updates the existing style element's textContent.
    baseStylesheet.textContent =
      ':root { --selection: #123456; --canvas-dot: #d3d3d3; }';
    await Promise.resolve();

    expect(provider.getTheme().selectionColor).toBe(0x123456ff);
  });
});
