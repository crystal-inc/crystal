import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  __resetThemeCacheForMeasurement,
  createStateProvider,
} from '@/features/editor/core/engine/stateProvider';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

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

  it("draws the page's own background and wakes when it changes", async () => {
    const { setTheme, setPreference, preference } = useAppThemeStore.getState();
    setTheme('light');
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-page-bg' });
    const page = doc.getPages()[0]!;
    setCurrentDoc(doc);
    attachSceneGraph(page.sceneGraph);
    try {
      const provider = createStateProvider();
      const listener = vi.fn();
      const stop = provider.subscribe(listener);

      await doc.atomic('Canvas background', () =>
        doc.setPageCanvasBackground(page.id, {
          color: '#336699',
          pattern: 'dots',
        }),
      );

      expect(listener).toHaveBeenCalled();
      expect(provider.getTheme().background).toBe(0x336699);
      expect(provider.getTheme().backgroundPattern).toBe('dots');
      setTheme('dark');
      expect(provider.getTheme()).toMatchObject({
        background: 0x242424,
        backgroundPattern: 'dots',
      });
      listener.mockClear();
      await doc.atomic('Dark colour', () =>
        doc.setPageDarkCanvasColor(page.id, '#101518'),
      );
      expect(listener).toHaveBeenCalled();
      expect(provider.getTheme().background).toBe(0x101518);
      setTheme('light');
      expect(provider.getTheme().background).toBe(0x336699);
      setTheme('dark');
      expect(provider.getTheme().background).toBe(0x101518);
      doc.undo.undo();
      expect(provider.getTheme().background).toBe(0x242424);
      expect(page.canvasBackground?.color).toBe('#336699');
      stop();
    } finally {
      setPreference(preference);
      useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
      setCurrentDoc(null);
      await doc.destroy();
    }
  });
});
